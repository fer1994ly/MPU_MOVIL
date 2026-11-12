export type MagnetometerState = 'unavailable' | 'no-data' | 'active';

export interface MagnetometerStatus {
  state: MagnetometerState;
  label: string;
  hint?: string;
}

export interface MagnetometerInput {
  /** Whether the browser exposes the generic `Magnetometer` sensor API. */
  supported: boolean;
  /** Time (same clock as `now`) of the last pose that reported `magnetometer: true`. */
  lastMagAt: number | undefined;
  now: number;
  /** A report older than this no longer counts as active. Default 1000 ms. */
  windowMs?: number;
}

export const MAGNETOMETER_FLAG_HINT = 'Enable chrome://flags/#enable-generic-sensor-extra-classes and restart Chrome.';

/** Derives the badge state shown next to the connection status. */
export function magnetometerStatus({ supported, lastMagAt, now, windowMs = 1000 }: MagnetometerInput): MagnetometerStatus {
  if (!supported) {
    return { state: 'unavailable', label: 'Magnetometer: not available', hint: MAGNETOMETER_FLAG_HINT };
  }
  if (lastMagAt !== undefined && now - lastMagAt <= windowMs) {
    return { state: 'active', label: 'Magnetometer: active (MARG)' };
  }
  return { state: 'no-data', label: 'Magnetometer: no data' };
}
