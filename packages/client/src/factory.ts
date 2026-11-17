import { BinaryCodec, JsonCodec, type SensorProvider } from '@mpu-movil/core';
import { PoseTracker } from './app/pose-tracker';
import { ComplementaryFilter, MadgwickFilter } from './fusion';
import {
  DeviceMotionProvider,
  type DeviceMotionConvention,
  GenericSensorProvider,
  isDeviceMotionSupported,
  isGenericSensorSupported,
  SmoothingSensorProvider,
  type SensorSmoothingOptions,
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
  /**
   * Axis/sign layout of `devicemotion` values. Default `'auto'`: iOS WebKit's layout on iPhone/iPad,
   * the W3C layout elsewhere.
   */
  deviceMotionConvention?: DeviceMotionConvention;
  /**
   * Smooths sensor readings before fusion: low-pass filtering plus rest detection that learns the
   * gyro offset and holds the pose still while the phone does not move. On by default; pass options
   * to tune it, or `false` for raw readings.
   */
  smoothing?: SensorSmoothingOptions | false;
  /** Sensor sampling frequency in Hz for the Generic Sensor API. Default 60. */
  sensorFrequencyHz?: number;
  /** WebSocket constructor override (tests, non-browser runtimes). Default `globalThis.WebSocket`. */
  webSocket?: WebSocketConstructor;
}

/** Picks a browser sensor provider; `scope` is the object probed for APIs (default `globalThis`). */
export function resolveProvider(
  choice: ProviderChoice,
  frequency?: number,
  scope: object = globalThis,
  convention: DeviceMotionConvention = 'auto',
): SensorProvider {
  const generic = () => new GenericSensorProvider(frequency === undefined ? {} : { frequency });
  const deviceMotion = () => new DeviceMotionProvider({ convention });
  if (choice === 'generic') return generic();
  if (choice === 'devicemotion') return deviceMotion();
  if (isGenericSensorSupported(scope)) return generic();
  if (isDeviceMotionSupported(scope)) return deviceMotion();
  throw new Error('No supported sensor API found (need Generic Sensor API or DeviceMotion)');
}

const randomId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `device-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
};

/** Builds a `PoseTracker` wired with browser defaults: sensors -> filter -> codec -> WebSocket. */
export function createBrowserTracker(options: BrowserTrackerOptions): PoseTracker {
  const choice = options.provider ?? 'auto';
  const sensors =
    typeof choice === 'string'
      ? resolveProvider(choice, options.sensorFrequencyHz, globalThis, options.deviceMotionConvention)
      : choice;
  const provider = options.smoothing === false ? sensors : new SmoothingSensorProvider(sensors, options.smoothing);
  return new PoseTracker({
    provider,
    filter: options.filter === 'complementary' ? new ComplementaryFilter() : new MadgwickFilter(),
    codec: options.codec === 'binary' ? new BinaryCodec() : new JsonCodec(),
    transport: new WebSocketClientTransport({
      url: options.url,
      ...(options.webSocket ? { webSocket: options.webSocket } : {}),
    }),
    deviceId: options.deviceId ?? randomId(),
    ...(options.sendRateHz !== undefined ? { sendRateHz: options.sendRateHz } : {}),
  });
}
