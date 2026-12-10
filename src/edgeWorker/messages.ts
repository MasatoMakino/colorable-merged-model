export interface EdgeWorkerInitMessage {
  type: "init";
  /** Absolute URL: a relative URL would resolve against the worker script. */
  wasmUrl: string;
}

export interface EdgeWorkerTaskMessage {
  type: "task";
  id: number;
  position: Float32Array;
  index: Uint16Array | Uint32Array | null;
  thresholdDot: number;
  precision: number;
  computeBounds: boolean;
}

/** Computes the bounds of a position array, without generating edges. */
export interface EdgeWorkerBoundsTaskMessage {
  type: "bounds";
  id: number;
  position: Float32Array;
}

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

/** The copied arrays of one geometry of a merge. */
export interface MergeTaskSource {
  /**
   * The values of `index.getX()`, or null for a geometry without an index.
   * The worker adds the vertex offset of the geometry to each value.
   */
  index: AttributeArray | null;
  /** The value of `attributes.position.count`, for the vertex offset of the next geometries. Zero without an index. */
  vertexCount: number;
  /** One array per merged attribute, in the order of the layout. */
  attributes: AttributeArray[];
  /** One array per morph target, in the order of the layout. */
  morphTargets: AttributeArray[];
}

/** Concatenates the arrays of geometries, as `mergeGeometries()` of three.js does. */
export interface EdgeWorkerMergeTaskMessage {
  type: "merge";
  id: number;
  sources: MergeTaskSource[];
  /** The position of the attribute whose bounds the worker computes, or -1 for no bounds. */
  boundsAttribute: number;
}

export type EdgeWorkerRequest =
  | EdgeWorkerInitMessage
  | EdgeWorkerTaskMessage
  | EdgeWorkerBoundsTaskMessage
  | EdgeWorkerMergeTaskMessage;

/** The boundingBox (min, max) and the boundingSphere (center, radius) of a position array. */
export interface GeometryBounds {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  radius: number;
}

export interface EdgeWorkerDoneMessage {
  type: "done";
  id: number;
  position: Float32Array;
  /** Null when the task did not ask for the bounds, or when the edges are empty. */
  bounds: GeometryBounds | null;
}

export interface EdgeWorkerBoundsDoneMessage {
  type: "boundsDone";
  id: number;
  /** Null when the position array is empty. */
  bounds: GeometryBounds | null;
}

export interface EdgeWorkerMergeDoneMessage {
  type: "mergeDone";
  id: number;
  /** Uint32Array when a value is 65535 or larger, as `setIndex()` of three.js chooses for a plain array. */
  index: Uint16Array | Uint32Array | null;
  attributes: AttributeArray[];
  morphTargets: AttributeArray[];
  /** Null when the task asked for no bounds, or when the attribute is empty. */
  bounds: GeometryBounds | null;
}

/** The module loaded. The run time of a task counts from this message or from the post of the task, whichever is later. */
export interface EdgeWorkerReadyMessage {
  type: "ready";
}

/** The module failed to load, so no edge task of this worker can run. */
export interface EdgeWorkerInitErrorMessage {
  type: "initError";
  message: string;
}

export interface EdgeWorkerTaskErrorMessage {
  type: "taskError";
  id: number;
  message: string;
}

export type EdgeWorkerResponse =
  | EdgeWorkerReadyMessage
  | EdgeWorkerDoneMessage
  | EdgeWorkerBoundsDoneMessage
  | EdgeWorkerMergeDoneMessage
  | EdgeWorkerInitErrorMessage
  | EdgeWorkerTaskErrorMessage;
