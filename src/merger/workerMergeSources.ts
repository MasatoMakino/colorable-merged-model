import {
  BufferAttribute,
  BufferGeometry,
  type InterleavedBufferAttribute,
  type TypedArray,
} from "three";
import type {
  AttributeArray,
  EdgeWorkerMergeDoneMessage,
  MergeTaskSource,
} from "../edgeWorker/messages.js";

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
  /** The position of the target in the morph attribute. */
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
      return null;
    }
  }
  return layout;
}

/**
 * Returns the layout of the merge, or null where `mergeGeometries()` of
 * three.js returns null: the geometries have incompatible attributes, morph
 * attributes, or index usage. The checks run in the order of three.js.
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

  for (const geometry of geometries) {
    if (indexed !== (geometry.index !== null)) return null;
    let attributesCount = 0;
    for (const name of Object.keys(geometry.attributes)) {
      if (!attributesUsed.has(name)) return null;
      const list = attributes.get(name) ?? [];
      list.push(geometry.attributes[name]);
      attributes.set(name, list);
      attributesCount++;
    }
    if (attributesCount !== attributesUsed.size) return null;
    if (morphTargetsRelative !== geometry.morphTargetsRelative) return null;
    let morphAttributesCount = 0;
    for (const name of Object.keys(geometry.morphAttributes)) {
      if (!morphAttributesUsed.has(name)) return null;
      const targets = (geometry.morphAttributes as MorphAttributeMap)[name];
      if (targets.length !== firstMorphAttributes[name].length) return null;
      const list = morphAttributes.get(name) ?? [];
      list.push(targets);
      morphAttributes.set(name, list);
      morphAttributesCount++;
    }
    if (morphAttributesCount !== morphAttributesUsed.size) return null;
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
 * Returns the position of the attribute whose bounds the worker can compute:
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

/**
 * Copies the values that `mergeAttributes()` of three.js writes for one
 * attribute: the array of a BufferAttribute, and the components of an
 * InterleavedBufferAttribute through a BufferAttribute of the merged layout.
 */
function copyAttribute(attribute: SourceAttribute, layout: AttributeLayout): AttributeArray {
  if (!(attribute as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) {
    return (attribute.array as AttributeArray).slice();
  }
  const copy = new BufferAttribute(
    new layout.arrayType(attribute.count * layout.itemSize) as TypedArray,
    layout.itemSize,
    layout.normalized,
  );
  for (let i = 0; i < attribute.count; i++) {
    for (let c = 0; c < layout.itemSize; c++) {
      copy.setComponent(i, c, attribute.getComponent(i, c));
    }
  }
  return copy.array as AttributeArray;
}

/** Copies the values of `index.getX()`, which `mergeGeometries()` of three.js reads. */
function copyIndex(index: BufferAttribute): AttributeArray {
  const isInterleaved =
    (index as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute === true;
  if (!isInterleaved && index.itemSize === 1 && !index.normalized) {
    return (index.array as AttributeArray).slice();
  }
  const values = new Float64Array(index.count);
  for (let i = 0; i < index.count; i++) values[i] = index.getX(i);
  return values;
}

/** Copies the arrays of one geometry that the layout reads. */
export function copyMergeSource(geometry: BufferGeometry, layout: MergeLayout): MergeTaskSource {
  return {
    index: layout.indexed ? copyIndex(geometry.index as BufferAttribute) : null,
    vertexCount: layout.indexed ? geometry.attributes.position.count : 0,
    attributes: layout.attributes.map((attribute) =>
      copyAttribute((geometry.attributes as AttributeMap)[attribute.name], attribute),
    ),
    morphTargets: layout.morphTargets.map((target) =>
      copyAttribute(
        (geometry.morphAttributes as MorphAttributeMap)[target.name][target.target],
        target,
      ),
    ),
  };
}

/** Lists the buffers of the copied arrays, which the pool transfers to the worker. */
export function listMergeBuffers(sources: MergeTaskSource[]): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  for (const source of sources) {
    if (source.index !== null) buffers.push(source.index.buffer as ArrayBuffer);
    for (const array of source.attributes) buffers.push(array.buffer as ArrayBuffer);
    for (const array of source.morphTargets) buffers.push(array.buffer as ArrayBuffer);
  }
  return buffers;
}

function toAttribute(array: AttributeArray, layout: AttributeLayout): BufferAttribute {
  const attribute = new BufferAttribute(array as TypedArray, layout.itemSize, layout.normalized);
  if (layout.gpuType !== undefined) attribute.gpuType = layout.gpuType as typeof attribute.gpuType;
  return attribute;
}

/** Builds the geometry that `mergeGeometries()` of three.js returns, from the arrays of the worker. */
export function buildMergedGeometry(
  layout: MergeLayout,
  answer: EdgeWorkerMergeDoneMessage,
): BufferGeometry {
  const merged = new BufferGeometry();
  merged.morphTargetsRelative = layout.morphTargetsRelative;
  if (answer.index !== null) merged.setIndex(new BufferAttribute(answer.index, 1));
  for (const [i, attribute] of layout.attributes.entries()) {
    merged.setAttribute(attribute.name, toAttribute(answer.attributes[i], attribute));
  }
  const morphAttributes = merged.morphAttributes as MorphAttributeMap;
  for (const [i, target] of layout.morphTargets.entries()) {
    const targets = morphAttributes[target.name] ?? [];
    targets.push(toAttribute(answer.morphTargets[i], target));
    morphAttributes[target.name] = targets;
  }
  return merged;
}
