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
  /** Transfer the position array back with the answer. */
  returnPosition?: boolean;
}

export type EdgeWorkerRequest =
  | EdgeWorkerInitMessage
  | EdgeWorkerTaskMessage
  | EdgeWorkerBoundsTaskMessage;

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
  /** The position array of the task, when the task asked for it. */
  position?: Float32Array;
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
  | EdgeWorkerInitErrorMessage
  | EdgeWorkerTaskErrorMessage;
