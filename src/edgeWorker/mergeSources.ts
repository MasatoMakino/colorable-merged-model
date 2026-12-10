import { computeBounds } from "./computeBounds.js";
import type {
  AttributeArray,
  EdgeWorkerMergeDoneMessage,
  EdgeWorkerMergeTaskMessage,
} from "./messages.js";

type AttributeArrayConstructor = new (length: number) => AttributeArray;

function concat(arrays: AttributeArray[]): AttributeArray {
  let length = 0;
  for (const array of arrays) length += array.length;
  const merged = new (arrays[0].constructor as AttributeArrayConstructor)(length);
  let offset = 0;
  for (const array of arrays) {
    merged.set(array, offset);
    offset += array.length;
  }
  return merged;
}

function mergeIndex(task: EdgeWorkerMergeTaskMessage): Uint16Array | Uint32Array | null {
  if (task.sources[0].index === null) return null;
  let length = 0;
  let needsUint32 = false;
  let vertexOffset = 0;
  for (const source of task.sources) {
    const index = source.index as AttributeArray;
    length += index.length;
    for (let i = 0; i < index.length; i++) {
      // The threshold of setIndex() of three.js, which keeps 65535 for primitive restart.
      if (index[i] + vertexOffset >= 65535) {
        needsUint32 = true;
        break;
      }
    }
    vertexOffset += source.vertexCount;
  }
  const merged = needsUint32 ? new Uint32Array(length) : new Uint16Array(length);
  let write = 0;
  vertexOffset = 0;
  for (const source of task.sources) {
    const index = source.index as AttributeArray;
    for (let i = 0; i < index.length; i++) merged[write++] = index[i] + vertexOffset;
    vertexOffset += source.vertexCount;
  }
  return merged;
}

/**
 * Returns the arrays that `mergeGeometries()` of three.js gives for the
 * geometries of the task, which the main thread has checked and copied.
 */
export function mergeSources(task: EdgeWorkerMergeTaskMessage): EdgeWorkerMergeDoneMessage {
  const { sources } = task;
  const attributes = sources[0].attributes.map((_, i) =>
    concat(sources.map((source) => source.attributes[i])),
  );
  const morphTargets = sources[0].morphTargets.map((_, i) =>
    concat(sources.map((source) => source.morphTargets[i])),
  );
  const bounds =
    task.boundsAttribute < 0
      ? null
      : computeBounds(attributes[task.boundsAttribute] as Float32Array);
  return {
    type: "mergeDone",
    id: task.id,
    index: mergeIndex(task),
    attributes,
    morphTargets,
    bounds,
  };
}
