import {
  BinaryCodec,
  JsonCodec,
  VIEWER_PROTOCOL_VERSION,
  encodeViewerMessage,
  peekViewerMessage,
  type FrameCodec,
  type PoseFrame,
  type ServerConnection,
  type ServerTransport,
  type WireData,
} from '@mpu-movil/core';
import { DeviceSession } from '../domain/device-session';
import type { Pose } from '../domain/pose';

export interface PoseServerDeps {
  transport: ServerTransport;
  /** A fixed codec, or 'auto' to decode text as JSON and bytes as binary. */
  codec: FrameCodec | 'auto';
  /** Smoothing factor in [0, 1) applied by every device session. Default 0 (off). */
  smoothing?: number;
  /**
   * Which connections may subscribe as viewers and receive every device's poses. `true` (default)
   * accepts all, `false` disables the relay, or pass a predicate (e.g. check a token or origin).
   */
  viewers?: boolean | ((connection: ServerConnection) => boolean);
}

interface Events {
  /** A connection bound itself to a device (first valid frame). */
  connect: (deviceId: string, session: DeviceSession) => void;
  pose: (pose: Pose, session: DeviceSession) => void;
  /** A connection bound to a device closed. The session is kept. */
  disconnect: (deviceId: string, session: DeviceSession) => void;
  /** A connection subscribed as a viewer and now receives every pose. */
  subscribe: (connectionId: string) => void;
  /** Invalid frames, listener exceptions and protocol violations. The connection stays open. */
  error: (error: unknown, connectionId: string) => void;
}

class AutoCodec implements FrameCodec {
  private readonly json = new JsonCodec();
  private readonly binary = new BinaryCodec();
  encode(frame: PoseFrame): WireData {
    return this.json.encode(frame);
  }
  decode(data: WireData): PoseFrame {
    return typeof data === 'string' ? this.json.decode(data) : this.binary.decode(data);
  }
}

/**
 * Application use case: accepts connections from a ServerTransport, decodes frames and
 * maintains one DeviceSession per device, emitting ready-to-use Poses. Depends only on ports.
 *
 * Each connection carries a single deviceId, bound on its first valid frame. A connection that
 * sends a viewer `subscribe` message instead becomes a viewer: it receives every processed pose
 * and device disconnect as viewer messages, and may not send frames.
 */
export class PoseServer {
  private readonly codec: FrameCodec;
  private readonly smoothing: number | undefined;
  private readonly deviceSessions = new Map<string, DeviceSession>();
  private readonly bound = new Map<string, string>(); // connection id -> device id
  private readonly open = new Map<string, () => void>(); // connection id -> teardown
  private readonly viewers = new Map<string, ServerConnection>(); // connection id -> viewer
  private readonly listeners: { [K in keyof Events]: Set<Events[K]> } = {
    connect: new Set(),
    pose: new Set(),
    disconnect: new Set(),
    subscribe: new Set(),
    error: new Set(),
  };
  private offConnection: (() => void) | undefined;

  constructor(private readonly deps: PoseServerDeps) {
    this.codec = deps.codec === 'auto' ? new AutoCodec() : deps.codec;
    this.smoothing = deps.smoothing;
  }

  async start(): Promise<void> {
    this.offConnection ??= this.deps.transport.onConnection((c) => this.handleConnection(c));
    await this.deps.transport.listen();
  }

  async stop(): Promise<void> {
    this.offConnection?.();
    this.offConnection = undefined;
    await this.deps.transport.close();
  }

  getSession(deviceId: string): DeviceSession | undefined {
    return this.deviceSessions.get(deviceId);
  }

  sessions(): DeviceSession[] {
    return [...this.deviceSessions.values()];
  }

  on<K extends keyof Events>(event: K, callback: Events[K]): () => void {
    const set = this.listeners[event] as Set<Events[K]>;
    set.add(callback);
    return () => {
      set.delete(callback);
    };
  }

  private handleConnection(connection: ServerConnection): void {
    const offMessage = connection.onMessage((data) => this.handleMessage(connection, data));
    const offClose = connection.onClose(() => {
      offMessage();
      offClose();
      this.open.delete(connection.id);
      this.viewers.delete(connection.id);
      const deviceId = this.bound.get(connection.id);
      this.bound.delete(connection.id);
      const session = deviceId === undefined ? undefined : this.deviceSessions.get(deviceId);
      if (deviceId !== undefined && session) {
        this.broadcast(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId }));
        this.emit('disconnect', deviceId, session);
      }
    });
    this.open.set(connection.id, () => {
      offMessage();
      offClose();
    });
  }

  private handleMessage(connection: ServerConnection, data: WireData): void {
    if (this.handleViewerMessage(connection, data)) return;
    if (this.viewers.has(connection.id)) {
      this.emit('error', new Error(`Connection ${connection.id} is a viewer and cannot send pose frames`), connection.id);
      return;
    }
    let frame: PoseFrame;
    try {
      frame = this.codec.decode(data);
    } catch (error) {
      this.emit('error', error, connection.id);
      return;
    }
    const boundId = this.bound.get(connection.id);
    if (boundId !== undefined && boundId !== frame.deviceId) {
      this.emit(
        'error',
        new Error(`Connection ${connection.id} is bound to device "${boundId}" but sent a frame for "${frame.deviceId}"`),
        connection.id,
      );
      return;
    }
    let session = this.deviceSessions.get(frame.deviceId);
    const isNewSession = !session;
    if (!session) {
      session = new DeviceSession(frame.deviceId, this.smoothing === undefined ? {} : { smoothing: this.smoothing });
      this.deviceSessions.set(frame.deviceId, session);
    }
    if (boundId === undefined) {
      this.bound.set(connection.id, frame.deviceId);
      if (!isNewSession) session.resetSequence(); // a reconnecting device restarts its counter
      this.emit('connect', frame.deviceId, session);
    }
    const pose = session.update(frame);
    if (!pose) return;
    if (this.viewers.size > 0) {
      const { x, y, z, w } = pose.quaternion;
      this.broadcast(
        encodeViewerMessage({
          v: VIEWER_PROTOCOL_VERSION,
          type: 'pose',
          deviceId: pose.deviceId,
          seq: pose.seq,
          t: pose.t,
          q: [x, y, z, w],
          euler: { yaw: pose.euler.yaw, pitch: pose.euler.pitch, roll: pose.euler.roll },
        }),
      );
    }
    this.emit('pose', pose, session);
  }

  /** Handles viewer protocol messages. Returns true when `data` was one (valid or not). */
  private handleViewerMessage(connection: ServerConnection, data: WireData): boolean {
    let message;
    try {
      message = peekViewerMessage(data);
    } catch (error) {
      this.emit('error', error, connection.id);
      return true;
    }
    if (!message) return false;
    const boundId = this.bound.get(connection.id);
    if (message.type !== 'subscribe') {
      this.emit('error', new Error(`Connection ${connection.id} sent a server-only viewer message "${message.type}"`), connection.id);
    } else if (boundId !== undefined) {
      this.emit('error', new Error(`Connection ${connection.id} is bound to device "${boundId}" and cannot subscribe as a viewer`), connection.id);
    } else if (!this.acceptsViewer(connection)) {
      this.emit('error', new Error(`Connection ${connection.id} was refused as a viewer`), connection.id);
    } else {
      this.viewers.set(connection.id, connection);
      this.emit('subscribe', connection.id);
    }
    return true;
  }

  private acceptsViewer(connection: ServerConnection): boolean {
    const policy = this.deps.viewers ?? true;
    if (typeof policy === 'boolean') return policy;
    try {
      return policy(connection);
    } catch (error) {
      this.emit('error', error, connection.id);
      return false;
    }
  }

  private broadcast(data: WireData): void {
    for (const viewer of [...this.viewers.values()]) {
      try {
        viewer.send(data);
      } catch (error) {
        this.emit('error', error, viewer.id);
      }
    }
  }

  private emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const cb of [...this.listeners[event]] as Array<(...a: Parameters<Events[K]>) => void>) {
      try {
        cb(...args);
      } catch (error) {
        if (event !== 'error') this.emit('error', error, 'listener');
      }
    }
  }
}
