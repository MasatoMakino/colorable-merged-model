import type { GeometryBounds } from "./messages.js";

/**
 * Computes the boundingBox and the boundingSphere that three.js computes for
 * a geometry with this position array: the same operations in the same
 * order, so the values are identical. Returns null for an empty array, for
 * which three.js gives an empty box and a sphere of radius 0 at the origin.
 */
export function computeBounds(position: Float32Array): GeometryBounds | null {
  const count = (position.length / 3) | 0;
  if (count === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = position[i * 3];
    const y = position[i * 3 + 1];
    const z = position[i * 3 + 2];
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  let maxRadiusSq = 0;
  for (let i = 0; i < count; i++) {
    const dx = centerX - position[i * 3];
    const dy = centerY - position[i * 3 + 1];
    const dz = centerZ - position[i * 3 + 2];
    maxRadiusSq = Math.max(maxRadiusSq, dx * dx + dy * dy + dz * dz);
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [centerX, centerY, centerZ],
    radius: Math.sqrt(maxRadiusSq),
  };
}
