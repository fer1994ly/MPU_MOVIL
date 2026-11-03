import {
  BinaryCodec,
  JsonCodec,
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
}

interface Events {
  /** A connection bound itself to a device (first valid frame). */
  connect: (deviceId: string, session: DeviceSession) => void;
  pose: (pose: Pose, session: DeviceSession) => void;
  /** A connection bound to a device closed. The session is kept. */
  disconnect: (deviceId: string, session: DeviceSession) => void;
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
 * Each connection carries a single deviceId, bound on its first valid frame.
 */
export class PoseServer {
  private readonly codec: FrameCodec;
  private readonly smoothing: number | undefined;
  private readonly deviceSessions = new Map<string, DeviceSession>();
  private readonly bound = new Map<string, string>(); // connection id -> device id
  private readonly open = new Map<string, () => void>(); // connection id -> teardown
  private readonly listeners: { [K in keyof Events]: Set<Events[K]> } = {
    connect: new Set(),
    pose: new Set(),
    disconnect: new Set(),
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
      const deviceId = this.bound.get(connection.id);
      this.bound.delete(connection.id);
      const session = deviceId === undefined ? undefined : this.deviceSessions.get(deviceId);
      if (deviceId !== undefined && session) this.emit('disconnect', deviceId, session);
    });
    this.open.set(connection.id, () => {
      offMessage();
      offClose();
    });
  }

  private handleMessage(connection: ServerConnection, data: WireData): void {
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
    if (pose) this.emit('pose', pose, session);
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
