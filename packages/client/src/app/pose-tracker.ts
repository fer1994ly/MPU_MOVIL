import {
  conjugate,
  multiply,
  toPoseFrame,
  type ClientTransport,
  type FrameCodec,
  type ImuSample,
  type OrientationFilter,
  type Quaternion,
  type SensorProvider,
  type TransportStatus,
} from '@mpu-movil/core';
import { hasUsableMagnetometer } from '../fusion/madgwick-filter';

/** Thrown by `PoseTracker.start()` when the user/OS denies sensor access. */
export class PermissionDeniedError extends Error {
  constructor(message = 'Sensor permission was denied') {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

/** Local pose update, emitted for every sample (not throttled). */
export interface PoseUpdate {
  /** Sample timestamp in milliseconds. */
  t: number;
  /** Orientation relative to the calibration reference (raw orientation until `calibrate()` is called). */
  orientation: Quaternion;
  /**
   * True when the processed sample carried a usable magnetometer vector (present, finite, non-zero),
   * i.e. the heading was magnetically corrected (MARG). False means gyro + accelerometer only.
   */
  magnetometer: boolean;
}

export interface PoseTrackerDeps {
  provider: SensorProvider;
  filter: OrientationFilter;
  codec: FrameCodec;
  transport: ClientTransport;
  deviceId: string;
  /** Maximum frames sent per second. Default 30. */
  sendRateHz?: number;
  /** Monotonic clock in ms used for send throttling. Default `performance.now()`. */
  clock?: () => number;
}

interface Events {
  pose: (update: PoseUpdate) => void;
  status: (status: TransportStatus) => void;
  error: (error: unknown) => void;
}

/**
 * Application use case: sensor samples -> orientation filter -> encoded
 * PoseFrames over a transport. Depends only on core ports.
 *
 * Frames are dropped (never queued) while the transport is not open.
 */
export class PoseTracker {
  private readonly deps: PoseTrackerDeps;
  private readonly minIntervalMs: number;
  private readonly clock: () => number;
  private readonly listeners: { [K in keyof Events]: Set<Events[K]> } = {
    pose: new Set(),
    status: new Set(),
    error: new Set(),
  };

  private seq = 0;
  private lastSentAt: number | undefined;
  private transportOpen = false;
  private reference: Quaternion | undefined;
  private lastRaw: Quaternion | undefined;
  private offSample: (() => void) | undefined;
  private offStatus: (() => void) | undefined;
  private running = false;

  constructor(deps: PoseTrackerDeps) {
    this.deps = deps;
    this.minIntervalMs = 1000 / (deps.sendRateHz ?? 30);
    this.clock = deps.clock ?? (() => performance.now());
  }

  /** Requests sensor permission, connects the transport and starts sampling. */
  async start(): Promise<void> {
    if (this.running) return;
    if (!(await this.deps.provider.requestPermission())) throw new PermissionDeniedError();
    this.running = true;
    this.offStatus = this.deps.transport.onStatus((status) => {
      this.transportOpen = status === 'open';
      this.emit('status', status);
    });
    this.offSample = this.deps.provider.onSample((sample) => this.handleSample(sample));
    try {
      await this.deps.transport.connect();
      await this.deps.provider.start();
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.offSample?.();
    this.offStatus?.();
    this.offSample = this.offStatus = undefined;
    this.deps.provider.stop();
    this.deps.transport.close();
    this.transportOpen = false;
    this.lastSentAt = undefined;
  }

  /**
   * Stores the current orientation as the reference: subsequent orientations are reported
   * relative to it. Returns false when no sample has been processed yet.
   */
  calibrate(): boolean {
    if (!this.lastRaw) return false;
    this.reference = this.lastRaw;
    return true;
  }

  on<K extends keyof Events>(event: K, callback: Events[K]): () => void {
    const set = this.listeners[event] as Set<Events[K]>;
    set.add(callback);
    return () => {
      set.delete(callback);
    };
  }

  private handleSample(sample: ImuSample): void {
    try {
      const raw = this.deps.filter.update(sample);
      this.lastRaw = raw;
      const orientation = this.reference ? multiply(conjugate(this.reference), raw) : raw;
      this.emit('pose', { t: sample.t, orientation, magnetometer: hasUsableMagnetometer(sample) });
      this.maybeSend(sample.t, orientation);
    } catch (error) {
      this.emit('error', error);
    }
  }

  private maybeSend(t: number, orientation: Quaternion): void {
    if (!this.transportOpen) return;
    const now = this.clock();
    if (this.lastSentAt !== undefined && now - this.lastSentAt < this.minIntervalMs - 1e-6) return;
    this.lastSentAt = now;
    const frame = toPoseFrame({ deviceId: this.deps.deviceId, seq: this.seq, t, orientation });
    this.seq = (this.seq + 1) >>> 0;
    this.deps.transport.send(this.deps.codec.encode(frame));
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
