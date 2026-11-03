import { BinaryCodec, JsonCodec, type MotionEstimator, type SensorProvider } from '@mpu-movil/core';
import { PoseTracker } from './app/pose-tracker';
import { ComplementaryFilter, MadgwickFilter } from './fusion';
import { ZuptMotionEstimator, type ZuptOptions } from './motion';
import {
  DeviceMotionProvider,
  GenericSensorProvider,
  isDeviceMotionSupported,
  isGenericSensorSupported,
} from './providers';
import { WebSocketClientTransport, type WebSocketConstructor } from './transport/websocket-client-transport';

export type ProviderChoice = 'auto' | 'devicemotion' | 'generic';

export interface BrowserTrackerOptions {
  /** WebSocket server URL, e.g. `wss://host:8080`. */
  url: string;
  /** Stable identifier for this phone. Default: a random UUID. */
  deviceId?: string;
  /**
   * Sensor source: `'auto'` (default) prefers the Generic Sensor API and falls back to DeviceMotion;
   * or pass a ready-made `SensorProvider`.
   */
  provider?: ProviderChoice | SensorProvider;
  /** Orientation filter. Default `'madgwick'`. */
  filter?: 'madgwick' | 'complementary';
  /** Wire format. Default `'json'`. The server must use the same codec. */
  codec?: 'json' | 'binary';
  /** Maximum frames per second. Default 30. */
  sendRateHz?: number;
  /** Sensor sampling frequency in Hz for the Generic Sensor API. Default 60. */
  sensorFrequencyHz?: number;
  /**
   * Relative-motion estimation: options for the default ZUPT estimator (e.g. pull displacement back
   * to zero while the phone rests), or a ready-made `MotionEstimator`.
   */
  motion?: ZuptOptions | MotionEstimator;
  /** WebSocket constructor override (tests, non-browser runtimes). Default `globalThis.WebSocket`. */
  webSocket?: WebSocketConstructor;
}

/** Picks a browser sensor provider; `scope` is the object probed for APIs (default `globalThis`). */
export function resolveProvider(
  choice: ProviderChoice,
  frequency?: number,
  scope: object = globalThis,
): SensorProvider {
  const generic = () => new GenericSensorProvider(frequency === undefined ? {} : { frequency });
  if (choice === 'generic') return generic();
  if (choice === 'devicemotion') return new DeviceMotionProvider();
  if (isGenericSensorSupported(scope)) return generic();
  if (isDeviceMotionSupported(scope)) return new DeviceMotionProvider();
  throw new Error('No supported sensor API found (need Generic Sensor API or DeviceMotion)');
}

const randomId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `device-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
};

const isMotionEstimator = (m: ZuptOptions | MotionEstimator | undefined): m is MotionEstimator =>
  typeof (m as MotionEstimator | undefined)?.update === 'function';

/** Builds a `PoseTracker` wired with browser defaults: sensors -> filter -> ZUPT -> codec -> WebSocket. */
export function createBrowserTracker(options: BrowserTrackerOptions): PoseTracker {
  const choice = options.provider ?? 'auto';
  const provider = typeof choice === 'string' ? resolveProvider(choice, options.sensorFrequencyHz) : choice;
  return new PoseTracker({
    provider,
    filter: options.filter === 'complementary' ? new ComplementaryFilter() : new MadgwickFilter(),
    estimator: isMotionEstimator(options.motion) ? options.motion : new ZuptMotionEstimator(options.motion),
    codec: options.codec === 'binary' ? new BinaryCodec() : new JsonCodec(),
    transport: new WebSocketClientTransport({
      url: options.url,
      ...(options.webSocket ? { webSocket: options.webSocket } : {}),
    }),
    deviceId: options.deviceId ?? randomId(),
    ...(options.sendRateHz !== undefined ? { sendRateHz: options.sendRateHz } : {}),
  });
}
