import * as vec from './vector3';

/** Vector helpers, namespaced to avoid clashing with quaternion helpers (`normalize`, ...). */
export const vector3 = vec;
export {
  identity,
  conjugate,
  multiply,
  normalize,
  inverse,
  fromAxisAngle,
  fromEuler,
  toEuler,
  rotateVector,
  slerp,
  angleBetween,
  relative,
} from './quaternion';
