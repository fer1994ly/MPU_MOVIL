import type { Quaternion } from '@mpu-movil/core';
import { quaternionToMatrix3d } from './cube';

/** CSS 3D phone-shaped cube; faces are labelled so the orientation is easy to read. */
export function Cube({ orientation }: { orientation: Quaternion | undefined }) {
  const transform = orientation ? quaternionToMatrix3d(orientation) : undefined;
  return (
    <div className="scene">
      <div className="tilt">
        <div className="cube" style={transform ? { transform } : undefined}>
          <div className="face screen">SCREEN</div>
          <div className="face back">BACK</div>
          <div className="face top">TOP (forward)</div>
          <div className="face bottom">BOTTOM</div>
          <div className="face right">RIGHT</div>
          <div className="face left">LEFT</div>
        </div>
      </div>
    </div>
  );
}

const f = (v: number): string => v.toFixed(1).padStart(7);

/** Fixed-width yaw/pitch/roll readout in degrees. */
export function Readout({ euler }: { euler: { yaw: number; pitch: number; roll: number } | undefined }) {
  return (
    <pre className="readout" data-testid="readout">
      {euler ? `yaw   ${f(euler.yaw)}\npitch ${f(euler.pitch)}\nroll  ${f(euler.roll)}` : 'yaw    --\npitch  --\nroll   --'}
    </pre>
  );
}
