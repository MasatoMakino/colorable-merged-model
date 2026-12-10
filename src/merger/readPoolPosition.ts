import type { BufferGeometry } from "three";

/**
 * Returns the position array that a worker reads as the values of the
 * attribute, or null when the attribute is interleaved, normalized, or not a
 * Float32Array.
 */
export function readPoolPosition(geometry: BufferGeometry): Float32Array | null {
  const positionAttr = geometry.getAttribute("position");
  const isInterleaved =
    (positionAttr as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute ===
    true;
  if (isInterleaved || positionAttr.normalized) return null;
  if (!(positionAttr.array instanceof Float32Array)) return null;
  return positionAttr.array;
}
