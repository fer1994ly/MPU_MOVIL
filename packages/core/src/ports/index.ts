import type { ImuSample } from '../domain/imu';
import type { Quaternion } from '../domain/quaternion';
import type { PoseFrame } from '../protocol/pose-frame';

/** Wire payload: text for JSON, bytes for binary codecs. */
export type WireData = string | Uint8Array;

/** Source of raw IMU samples (e.g. a browser sensor API). */
export interface SensorProvider {
  /** Asks the user/OS for sensor access. Resolves true when granted. */
  requestPermission(): Promise<boolean>;
  start(): Promise<void>;
  stop(): void;
  /** Subscribes to samples. Returns an unsubscribe function. */
  onSample(callback: (sample: ImuSample) => void): () => void;
}

/** Sensor-fusion algorithm producing an orientation from IMU samples. */
export interface OrientationFilter {
  update(sample: ImuSample): Quaternion;
  /** Resets internal state, optionally seeding the orientation. */
  reset(initial?: Quaternion): void;
}

/** Serialises PoseFrames to and from their wire format. */
export interface FrameCodec {
  encode(frame: PoseFrame): WireData;
  /** Must validate its input and throw `InvalidFrameError` when malformed. */
  decode(data: WireData): PoseFrame;
}

export type TransportStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface ClientTransport {
  connect(): Promise<void>;
  send(data: WireData): void;
  close(): void;
  /** Subscribes to status changes. Returns an unsubscribe function. */
  onStatus(callback: (status: TransportStatus) => void): () => void;
  /** Subscribes to data sent by the server (e.g. viewer messages). Returns an unsubscribe function. */
  onMessage(callback: (data: WireData) => void): () => void;
}

/** One connected remote peer, as seen by the server. */
export interface ServerConnection {
  readonly id: string;
  /** Sends data to this peer. Silently dropped once the connection is closed. */
  send(data: WireData): void;
  onMessage(callback: (data: WireData) => void): () => void;
  onClose(callback: () => void): () => void;
}

export interface ServerTransport {
  listen(): Promise<void>;
  close(): Promise<void>;
  /** Subscribes to new connections. Returns an unsubscribe function. */
  onConnection(callback: (connection: ServerConnection) => void): () => void;
}
