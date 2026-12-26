import type { BufferAttribute, InterleavedBufferAttribute } from "three";

type AnyAttribute = BufferAttribute | InterleavedBufferAttribute;

export function isInterleaved(attribute: AnyAttribute): attribute is InterleavedBufferAttribute {
  return (
    (attribute as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute === true
  );
}

/** True when `attribute.array` holds the values that `getX()` returns, in order. */
export function hasPlainValues(attribute: AnyAttribute): attribute is BufferAttribute {
  return !isInterleaved(attribute) && !attribute.normalized;
}
