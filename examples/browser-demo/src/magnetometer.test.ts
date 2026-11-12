import { describe, expect, it } from 'vitest';
import { magnetometerStatus } from './magnetometer';

describe('magnetometerStatus', () => {
  it('is unavailable (with the flag hint) when the API does not exist', () => {
    const s = magnetometerStatus({ supported: false, lastMagAt: undefined, now: 0 });
    expect(s.state).toBe('unavailable');
    expect(s.label).toBe('Magnetometer: not available');
    expect(s.hint).toContain('chrome://flags/#enable-generic-sensor-extra-classes');
  });

  it('is unavailable even if a stale reading time is supplied', () => {
    expect(magnetometerStatus({ supported: false, lastMagAt: 0, now: 10 }).state).toBe('unavailable');
  });

  it('is "no data" when the API exists but no pose reported a magnetometer yet', () => {
    const s = magnetometerStatus({ supported: true, lastMagAt: undefined, now: 5000 });
    expect(s.state).toBe('no-data');
    expect(s.label).toBe('Magnetometer: no data');
  });

  it('is active when a pose reported the magnetometer within the window', () => {
    const s = magnetometerStatus({ supported: true, lastMagAt: 4500, now: 5000 });
    expect(s.state).toBe('active');
    expect(s.label).toBe('Magnetometer: active (MARG)');
  });

  it('falls back to "no data" once the last report is older than the window', () => {
    expect(magnetometerStatus({ supported: true, lastMagAt: 3999, now: 5000 }).state).toBe('no-data');
    expect(magnetometerStatus({ supported: true, lastMagAt: 4000, now: 5000 }).state).toBe('active');
    expect(magnetometerStatus({ supported: true, lastMagAt: 0, now: 600, windowMs: 500 }).state).toBe('no-data');
  });
});
