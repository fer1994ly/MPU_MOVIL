import {
  InvalidViewerMessageError,
  VIEWER_PROTOCOL_VERSION,
  decodeViewerMessage,
  encodeViewerMessage,
  tupleToQuaternion,
  type ClientTransport,
  type Quaternion,
  type TransportStatus,
  type WireData,
} from '@mpu-movil/core';

/** A device pose as relayed by a `PoseServer` to its viewers. */
export interface ViewerPose {
  deviceId: string;
  seq: number;
  /** Sample timestamp in milliseconds. */
  t: number;
  /** Orientation relative to the device's calibration reference. */
  orientation: Quaternion;
  /** Degrees, Z-Y'-X'' yaw/pitch/roll. */
  euler: { yaw: number; pitch: number; roll: number };
}

export interface PoseViewerDeps {
  transport: ClientTransport;
}

interface Events {
  pose: (pose: ViewerPose) => void;
  /** A device's connection to the server closed. */
  disconnect: (deviceId: string) => void;
  status: (status: TransportStatus) => void;
  /** Malformed or unexpected data from the server, and listener exceptions. */
  error: (error: unknown) => void;
}

/**
 * Application use case for the display side (e.g. a PC): subscribes to a `PoseServer` over any
 * `ClientTransport` and exposes the latest pose of every device. Re-subscribes after each reconnect.
 */
export class PoseViewer {
  private readonly listeners: { [K in keyof Events]: Set<Events[K]> } = {
    pose: new Set(),
    disconnect: new Set(),
    status: new Set(),
    error: new Set(),
  };
  private readonly latest = new Map<string, ViewerPose>();
  private offStatus: (() => void) | undefined;
  private offMessage: (() => void) | undefined;

  constructor(private readonly deps: PoseViewerDeps) {}

  /** Connects the transport and subscribes. Safe to call again after `stop()`. */
  async start(): Promise<void> {
    if (this.offStatus) return;
    const { transport } = this.deps;
    this.offStatus = transport.onStatus((status) => {
      if (status === 'open') transport.send(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' }));
      // Disconnects that happen while this viewer is offline are never relayed, so start over.
      if (status === 'closed' || status === 'error') this.forgetAll();
      this.emit('status', status);
    });
    this.offMessage = transport.onMessage((data) => this.handle(data));
    try {
      await transport.connect();
    } catch (error) {
      this.offMessage();
      this.offMessage = undefined;
      this.offStatus();
      this.offStatus = undefined;
      throw error;
    }
  }

  stop(): void {
    if (!this.offStatus) return;
    this.offMessage?.();
    this.offMessage = undefined;
    this.offStatus();
    this.offStatus = undefined;
    this.deps.transport.close();
    this.forgetAll();
    this.emit('status', 'closed');
  }

  /** Latest pose of every connected device, in order of first appearance. */
  devices(): ViewerPose[] {
    return [...this.latest.values()];
  }

  getDevice(deviceId: string): ViewerPose | undefined {
    return this.latest.get(deviceId);
  }

  on<K extends keyof Events>(event: K, callback: Events[K]): () => void {
    const set = this.listeners[event] as Set<Events[K]>;
    set.add(callback);
    return () => {
      set.delete(callback);
    };
  }

  private forgetAll(): void {
    const ids = [...this.latest.keys()];
    this.latest.clear();
    for (const id of ids) this.emit('disconnect', id);
  }

  private handle(data: WireData): void {
    let message;
    try {
      message = decodeViewerMessage(data);
    } catch (error) {
      this.emit('error', error);
      return;
    }
    if (message.type === 'pose') {
      const pose: ViewerPose = {
        deviceId: message.deviceId,
        seq: message.seq,
        t: message.t,
        orientation: tupleToQuaternion(message.q),
        euler: message.euler,
      };
      this.latest.set(pose.deviceId, pose);
      this.emit('pose', pose);
    } else if (message.type === 'disconnect') {
      this.latest.delete(message.deviceId);
      this.emit('disconnect', message.deviceId);
    } else {
      this.emit('error', new InvalidViewerMessageError(`Invalid viewer message: unexpected "${message.type}" from server`));
    }
  }

  private emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const cb of [...this.listeners[event]] as Array<(...a: Parameters<Events[K]>) => void>) {
      try {
        cb(...args);
      } catch (error) {
        if (event !== 'error') this.emit('error', error);
      }
    }
  }
}
