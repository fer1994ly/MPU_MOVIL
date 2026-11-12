import type { Quaternion } from '@mpu-movil/core';

/**
 * Converts a device->world quaternion (world: Z up, device: +X right, +Y top edge, +Z out of the
 * screen) into a CSS `matrix3d()` for an element modelled in CSS axes (x right, y down, z towards
 * the viewer), seen by a viewer standing south of the origin looking north.
 *
 * World (x, y, z) maps to CSS (x, -z, -y); the rotation is conjugated by that axis change.
 * Therefore: device +Y (top edge) is CSS -Z (away), device +Z (screen) is CSS -Y (up).
 */
export function quaternionToMatrix3d(q: Quaternion): string {
  const { x, y, z, w } = q;
  const r = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ] as const;
  const p = [0, 2, 1] as const; // CSS axis -> world axis
  const s = [1, -1, -1] as const; // CSS axis sign
  const css = (row: 0 | 1 | 2, col: 0 | 1 | 2): number => s[row] * s[col] * r[p[row]]![p[col]]!;
  const cells: number[] = [];
  for (const col of [0, 1, 2] as const) {
    for (const row of [0, 1, 2] as const) cells.push(css(row, col));
    cells.push(0);
  }
  cells.push(0, 0, 0, 1);
  return `matrix3d(${cells.map((v) => String(+v.toFixed(6) + 0)).join(',')})`;
}
