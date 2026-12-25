import {
  BufferAttribute,
  BufferGeometry,
  type InterleavedBufferAttribute,
  type TypedArray,
} from "three";
import { hasPlainValues, isInterleaved } from "../plainAttribute.js";
import { runInSlices } from "./MainThreadSlices.js";

/** A typed array of an attribute, as BufferAttribute accepts. */
export type AttributeArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

type SourceAttribute = BufferAttribute | InterleavedBufferAttribute;
type AttributeMap = Record<string, SourceAttribute>;
type MorphAttributeMap = Record<string, SourceAttribute[]>;
type AttributeArrayConstructor = new (length: number) => AttributeArray;

interface AttributeLayout {
  name: string;
  itemSize: number;
  normalized: boolean;
  gpuType: number | undefined;
  arrayType: AttributeArrayConstructor;
}

interface MorphTargetLayout extends AttributeLayout {
  /** The index of the target in the morph attribute. */
  target: number;
}

/**
 * The attributes, morph targets, and index of a merge, in the order of
 * `mergeGeometries()` of three.js.
 */
export interface MergeLayout {
  indexed: boolean;
  morphTargetsRelative: boolean;
  attributes: AttributeLayout[];
  morphTargets: MorphTargetLayout[];
}

/** Logs the reason, as `mergeGeometries()` of three.js does before it returns null. */
function incompatible(reason: string): null {
  console.error(`EdgeWorkerPool: mergeGeometries() failed: ${reason}.`);
  return null;
}

/** The checks of `mergeAttributes()` of three.js. */
function readAttributeLayout(name: string, attributes: SourceAttribute[]): AttributeLayout | null {
  const first = attributes[0];
  const layout: AttributeLayout = {
    name,
    itemSize: first.itemSize,
    normalized: first.normalized,
    gpuType: (first as { gpuType?: number }).gpuType,
    arrayType: first.array.constructor as AttributeArrayConstructor,
  };
  for (const attribute of attributes) {
    if (
      attribute.array.constructor !== layout.arrayType ||
      attribute.itemSize !== layout.itemSize ||
      attribute.normalized !== layout.normalized ||
      (attribute as { gpuType?: number }).gpuType !== layout.gpuType
    ) {
      return incompatible(
        `the "${name}" attributes need the same array type, itemSize, normalized, and gpuType`,
      );
    }
  }
  return layout;
}

/**
 * Returns the layout of the merge, or null where `mergeGeometries()` of
 * three.js returns null: the geometries have incompatible attributes, morph
 * attributes, or index usage. Logs the reason as three.js does.
 */
export function readMergeLayout(geometries: readonly BufferGeometry[]): MergeLayout | null {
  const first = geometries[0];
  const indexed = first.index !== null;
  const attributesUsed = new Set(Object.keys(first.attributes));
  const morphAttributesUsed = new Set(Object.keys(first.morphAttributes));
  const firstMorphAttributes = first.morphAttributes as MorphAttributeMap;
  const attributes = new Map<string, SourceAttribute[]>();
  const morphAttributes = new Map<string, SourceAttribute[][]>();
  const morphTargetsRelative = first.morphTargetsRelative;

  for (const [i, geometry] of geometries.entries()) {
    const at = `the geometry at index ${i}`;
    if (indexed !== (geometry.index !== null)) {
      return incompatible(`${at} needs an index as the first geometry has, or none`);
    }
    let attributesCount = 0;
    for (const name of Object.keys(geometry.attributes)) {
      if (!attributesUsed.has(name)) {
        return incompatible(`${at} has the "${name}" attribute, which the first geometry has not`);
      }
      const list = attributes.get(name) ?? [];
      list.push(geometry.attributes[name]);
      attributes.set(name, list);
      attributesCount++;
    }
    if (attributesCount !== attributesUsed.size) {
      return incompatible(`${at} needs the attributes of the first geometry`);
    }
    if (morphTargetsRelative !== geometry.morphTargetsRelative) {
      return incompatible(`${at} needs the morphTargetsRelative of the first geometry`);
    }
    let morphAttributesCount = 0;
    for (const name of Object.keys(geometry.morphAttributes)) {
      const targets = (geometry.morphAttributes as MorphAttributeMap)[name];
      if (!morphAttributesUsed.has(name) || targets.length !== firstMorphAttributes[name].length) {
        return incompatible(`${at} needs the "${name}" morph targets of the first geometry`);
      }
      const list = morphAttributes.get(name) ?? [];
      list.push(targets);
      morphAttributes.set(name, list);
      morphAttributesCount++;
    }
    if (morphAttributesCount !== morphAttributesUsed.size) {
      return incompatible(`${at} needs the morph attributes of the first geometry`);
    }
  }

  const layout: MergeLayout = {
    indexed,
    morphTargetsRelative,
    attributes: [],
    morphTargets: [],
  };
  for (const [name, list] of attributes) {
    const attributeLayout = readAttributeLayout(name, list);
    if (attributeLayout === null) return null;
    layout.attributes.push(attributeLayout);
  }
  for (const [name, list] of morphAttributes) {
    for (let target = 0; target < list[0].length; target++) {
      const targetLayout = readAttributeLayout(
        name,
        list.map((targets) => targets[target]),
      );
      if (targetLayout === null) return null;
      layout.morphTargets.push({ ...targetLayout, target });
    }
  }
  return layout;
}

/**
 * Returns the index in `layout.attributes` of the position attribute whose bounds a worker can compute:
 * a position of a Float32Array that is not normalized, without morph targets.
 * Returns -1 otherwise, for which three.js computes the bounds.
 */
export function readBoundsAttribute(layout: MergeLayout): number {
  if (layout.morphTargets.some((target) => target.name === "position")) return -1;
  const position = layout.attributes.findIndex((attribute) => attribute.name === "position");
  if (position < 0) return -1;
  const attribute = layout.attributes[position];
  if (attribute.normalized || attribute.arrayType !== Float32Array) return -1;
  return position;
}

/** The merged arrays, in the order of the layout. */
export interface MergedArrays {
  index: Uint16Array | Uint32Array | null;
  attributes: AttributeArray[];
  morphTargets: AttributeArray[];
}

/**
 * The cost of one piece, in elements of a plain copy: 1 MB of a Float32Array,
 * well below a slice of MainThreadSlices.
 */
const PIECE_COST = 1 << 18;
/** The cost of an element that a loop reads from its array, against an element of a plain copy. */
const LOOP_COST = 2;
/** The cost of an element read through getComponent() or getX(). */
const ACCESSOR_COST = 8;

const pieceLength = (cost: number): number => Math.max(1, Math.floor(PIECE_COST / cost));

/**
 * Writes one attribute at `offset` of the merged array, as `mergeAttributes()`
 * of three.js does. Yields after each piece, so that the caller can pause.
 */
function* writeAttribute(
  target: AttributeArray,
  offset: number,
  attribute: SourceAttribute,
  layout: AttributeLayout,
): Generator<void> {
  if (!isInterleaved(attribute)) {
    const source = attribute.array as AttributeArray;
    const piece = pieceLength(1);
    for (let start = 0; start < source.length; start += piece) {
      target.set(source.subarray(start, start + piece), offset + start);
      yield;
    }
    return;
  }
  if (!attribute.normalized) {
    // getComponent() converts only normalized values, so this loop skips the accessors, which are slower.
    const { array, stride } = attribute.data;
    const { itemSize } = layout;
    const piece = pieceLength(LOOP_COST * itemSize);
    for (let start = 0; start < attribute.count; start += piece) {
      const end = Math.min(attribute.count, start + piece);
      for (let j = start; j < end; j++) {
        const read = j * stride + attribute.offset;
        const write = j * itemSize + offset;
        for (let c = 0; c < itemSize; c++) target[write + c] = array[read + c];
      }
      yield;
    }
    return;
  }
  const view = new BufferAttribute(target as TypedArray, layout.itemSize, layout.normalized);
  const tupleOffset = offset / layout.itemSize;
  const piece = pieceLength(ACCESSOR_COST * layout.itemSize);
  for (let start = 0; start < attribute.count; start += piece) {
    const end = Math.min(attribute.count, start + piece);
    for (let j = start; j < end; j++) {
      for (let c = 0; c < layout.itemSize; c++) {
        view.setComponent(j + tupleOffset, c, attribute.getComponent(j, c));
      }
    }
    yield;
  }
}

/** Allocates the merged arrays and writes the geometries into them. Yields as {@link writeAttribute} does. */
function* writeMergedArrays(
  geometries: readonly BufferGeometry[],
  layout: MergeLayout,
): Generator<void, MergedArrays> {
  const attributeOf = (geometry: BufferGeometry, name: string) =>
    (geometry.attributes as AttributeMap)[name];
  const morphTargetOf = (geometry: BufferGeometry, target: MorphTargetLayout) =>
    (geometry.morphAttributes as MorphAttributeMap)[target.name][target.target];
  const allocate = (
    layout: AttributeLayout,
    read: (geometry: BufferGeometry) => SourceAttribute,
  ) => {
    let length = 0;
    for (const geometry of geometries) length += read(geometry).count * layout.itemSize;
    return new layout.arrayType(length);
  };

  const attributes: AttributeArray[] = [];
  for (const a of layout.attributes) {
    attributes.push(allocate(a, (g) => attributeOf(g, a.name)));
    yield;
  }
  const morphTargets: AttributeArray[] = [];
  for (const t of layout.morphTargets) {
    morphTargets.push(allocate(t, (g) => morphTargetOf(g, t)));
    yield;
  }
  let index: Uint32Array | null = null;
  if (layout.indexed) {
    let length = 0;
    for (const geometry of geometries) length += (geometry.index as BufferAttribute).count;
    index = new Uint32Array(length);
    yield;
  }

  const attributeOffsets = attributes.map(() => 0);
  const morphOffsets = morphTargets.map(() => 0);
  let write = 0;
  let vertexOffset = 0;
  // The threshold of setIndex() of three.js, which keeps 65535 for primitive restart.
  let needsUint32 = false;
  for (const geometry of geometries) {
    for (const [i, a] of layout.attributes.entries()) {
      const attribute = attributeOf(geometry, a.name);
      yield* writeAttribute(attributes[i], attributeOffsets[i], attribute, a);
      attributeOffsets[i] += attribute.count * a.itemSize;
    }
    for (const [i, t] of layout.morphTargets.entries()) {
      const target = morphTargetOf(geometry, t);
      yield* writeAttribute(morphTargets[i], morphOffsets[i], target, t);
      morphOffsets[i] += target.count * t.itemSize;
    }
    if (index === null) continue;
    const source = geometry.index as BufferAttribute;
    const plain = hasPlainValues(source) && source.itemSize === 1;
    const piece = pieceLength(plain ? LOOP_COST : ACCESSOR_COST);
    const array = source.array;
    for (let start = 0; start < source.count; start += piece) {
      const end = Math.min(source.count, start + piece);
      for (let j = start; j < end; j++) {
        // The values of index.getX() of three.js, which reads a plain index as its array.
        const value = (plain ? array[j] : source.getX(j)) + vertexOffset;
        if (value >= 65535) needsUint32 = true;
        index[write++] = value;
      }
      yield;
    }
    vertexOffset += geometry.attributes.position.count;
  }
  return {
    index: index === null ? null : needsUint32 ? index : Uint16Array.from(index),
    attributes,
    morphTargets,
  };
}

/**
 * Merges the geometries into the arrays that `mergeGeometries()` of three.js
 * gives, on the main thread in short tasks after the calling task. `checkpoint`
 * runs at the start of each task, and stops the merge when it throws.
 */
export function mergeInTasks(
  geometries: readonly BufferGeometry[],
  layout: MergeLayout,
  checkpoint: () => void,
): Promise<MergedArrays> {
  return runInSlices(writeMergedArrays(geometries, layout), checkpoint);
}

function toAttribute(array: AttributeArray, layout: AttributeLayout): BufferAttribute {
  const attribute = new BufferAttribute(array as TypedArray, layout.itemSize, layout.normalized);
  if (layout.gpuType !== undefined) attribute.gpuType = layout.gpuType as typeof attribute.gpuType;
  return attribute;
}

/** Builds the geometry that `mergeGeometries()` of three.js returns, from the merged arrays. */
export function buildMergedGeometry(layout: MergeLayout, arrays: MergedArrays): BufferGeometry {
  const merged = new BufferGeometry();
  merged.morphTargetsRelative = layout.morphTargetsRelative;
  if (arrays.index !== null) merged.setIndex(new BufferAttribute(arrays.index, 1));
  for (const [i, attribute] of layout.attributes.entries()) {
    merged.setAttribute(attribute.name, toAttribute(arrays.attributes[i], attribute));
  }
  const morphAttributes = merged.morphAttributes as MorphAttributeMap;
  for (const [i, target] of layout.morphTargets.entries()) {
    const targets = morphAttributes[target.name] ?? [];
    targets.push(toAttribute(arrays.morphTargets[i], target));
    morphAttributes[target.name] = targets;
  }
  return merged;
}
