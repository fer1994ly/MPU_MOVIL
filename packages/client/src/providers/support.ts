/** True when the DeviceMotion API is present on `scope` (defaults to the global object). */
export function isDeviceMotionSupported(scope: object = globalThis): boolean {
  return 'DeviceMotionEvent' in scope;
}

/** True when both the Accelerometer and Gyroscope Generic Sensor classes exist on `scope`. */
export function isGenericSensorSupported(scope: object = globalThis): boolean {
  return 'Accelerometer' in scope && 'Gyroscope' in scope;
}
