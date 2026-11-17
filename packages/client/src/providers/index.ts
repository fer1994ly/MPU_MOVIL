export {
  DeviceMotionProvider,
  isAppleMobile,
  type DeviceMotionConvention,
  type DeviceMotionProviderOptions,
  type NavigatorLike,
  type DeviceMotionEventLike,
  type MotionEventTarget,
} from './device-motion-provider';
export {
  GenericSensorProvider,
  type GenericSensorProviderOptions,
  type SensorConstructor,
  type SensorLike,
  type PermissionsLike,
} from './generic-sensor-provider';
export { isDeviceMotionSupported, isGenericSensorSupported } from './support';
export { SmoothingSensorProvider, type SensorSmoothingOptions } from './smoothing-sensor-provider';
