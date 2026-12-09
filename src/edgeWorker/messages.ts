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
}

export type EdgeWorkerRequest = EdgeWorkerInitMessage | EdgeWorkerTaskMessage;

export interface EdgeWorkerDoneMessage {
  type: "done";
  id: number;
  position: Float32Array;
}

/** The module failed to load, so no task of this worker can run. */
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
  | EdgeWorkerDoneMessage
  | EdgeWorkerInitErrorMessage
  | EdgeWorkerTaskErrorMessage;
