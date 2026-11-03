export {
  DeviceMotionProvider,
  type DeviceMotionProviderOptions,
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
