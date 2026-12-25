import { Box3, type BufferGeometry, MathUtils, Sphere, Vector3 } from "three";
import type {
  EdgeWorkerBoundsDoneMessage,
  EdgeWorkerBoundsTaskMessage,
  EdgeWorkerDoneMessage,
  EdgeWorkerInitMessage,
  EdgeWorkerResponse,
  EdgeWorkerTaskMessage,
  GeometryBounds,
} from "./edgeWorker/messages.js";
import {
  buildMergedGeometry,
  mergeInTasks,
  readBoundsAttribute,
  readMergeLayout,
} from "./merger/mergeGeometriesInTasks.js";

/** The upper bound of a setTimeout delay. A larger delay fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export interface EdgeWorkerPoolOptions {
  /** URL of `edgeWorker.js`, loaded as a module worker. A relative URL resolves against the document. */
  workerUrl: string | URL;
  /** URL of `edges.wasm`. A relative URL resolves against the document, not against the worker. */
  wasmUrl: string | URL;
  /** Upper bound of live workers. Defaults to `min(2, hardwareConcurrency - 1)`, and at least 1. */
  maxWorkers?: number;
  /**
   * The longest time in milliseconds that a worker can run one task. The time
   * counts from when the worker has both the task and a loaded WASM module.
   * A task that runs longer rejects, and the pool stops its worker. The pool
   * starts a new worker when a task needs one. Without this option, a task
   * can run for any time.
   */
  taskTimeoutMs?: number;
}

export interface EdgeWorkerTaskOptions {
  /** The thresholdAngle of FastEdgesGeometry, in degrees. Defaults to 1. */
  thresholdAngle?: number;
  /** The precisionPoints of FastEdgesGeometry. Defaults to 6. */
  precisionPoints?: number;
  /** Also compute the bounds of the edges. Defaults to false. */
  computeBounds?: boolean;
  /**
   * Rejects the task with the reason of the signal when the signal aborts. A
   * task that waits for a worker leaves the pool. A task that runs keeps its
   * worker until the worker ends it or `taskTimeoutMs` stops the worker, and
   * the pool discards the result.
   */
  signal?: AbortSignal;
}

/**
 * The bounds are the values that `computeBoundingBox()` and
 * `computeBoundingSphere()` of three.js give for the position array. Both are
 * null when `computeBounds` is false, or when the position array is empty.
 */
export interface EdgeWorkerResult {
  position: Float32Array;
  boundingBox: Box3 | null;
  boundingSphere: Sphere | null;
}

/**
 * The values that `computeBoundingBox()` and `computeBoundingSphere()` of
 * three.js give for a position array.
 */
export interface GeometryBoundsResult {
  boundingBox: Box3;
  boundingSphere: Sphere;
}

export interface BoundsTaskOptions {
  /** Rejects the task with the reason of the signal when the signal aborts, as in {@link EdgeWorkerTaskOptions}. */
  signal?: AbortSignal;
}

export interface MergeTaskOptions {
  /**
   * Also compute the bounds of the merged geometry. The geometry gets no
   * bounds when its position is absent or empty, has morph targets, is
   * normalized, or is not a Float32Array. Defaults to false.
   */
  computeBounds?: boolean;
  /**
   * Stops the merge between its tasks, and rejects with the reason of the
   * signal, when the signal aborts. The bounds task works as in {@link EdgeWorkerTaskOptions}.
   */
  signal?: AbortSignal;
}

type TaskMessage = EdgeWorkerTaskMessage | EdgeWorkerBoundsTaskMessage;
type TaskAnswer = EdgeWorkerDoneMessage | EdgeWorkerBoundsDoneMessage;

interface PoolTask {
  id: number;
  /** The type of the message that answers the task, besides "taskError". */
  answerType: TaskAnswer["type"];
  cost: number;
  /**
   * Builds the message and lists the buffers to transfer. generate() and
   * computeBounds() transfer copies, so the caller keeps its arrays.
   */
  createMessage: (id: number) => { message: TaskMessage; transfer: Transferable[] };
  resolve: (answer: TaskAnswer) => void;
  reject: (reason: unknown) => void;
}

function toBoundsResult(bounds: GeometryBounds | null): GeometryBoundsResult | null {
  if (bounds === null) return null;
  return {
    boundingBox: new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max)),
    boundingSphere: new Sphere(new Vector3(...bounds.center), bounds.radius),
  };
}

interface PoolWorker {
  worker: Worker;
  /** The task that the worker runs. It stays set after an abort, until the worker answers or times out. */
  running: PoolTask | null;
  ready: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

function defaultMaxWorkers(): number {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 2;
  return Math.max(1, Math.min(2, cores - 1));
}

/**
 * A bounded pool of workers that generate edges with a WASM module, and
 * compute the bounds of geometries. {@link mergeGeometries} merges geometries
 * on the main thread in short tasks and computes their bounds in a worker.
 *
 * Each worker owns one WASM instance, so the pool needs no SharedArrayBuffer
 * and no cross-origin isolation. The workers start at the first task. An idle
 * worker keeps the largest memory that it has used: call {@link terminate}
 * when no more merges use the pool.
 *
 * When a worker or the WASM module fails to load, a worker fails while it
 * runs, or a worker sends a message that the pool cannot match, the pool
 * rejects every pending task, terminates its workers, and rejects every later
 * task. A task that runs longer than `taskTimeoutMs` rejects only itself.
 */
export class EdgeWorkerPool {
  readonly maxWorkers: number;
  readonly taskTimeoutMs: number | undefined;
  private readonly workerUrl: URL;
  private readonly wasmUrl: string;
  private readonly workers: PoolWorker[] = [];
  private readonly idle: PoolWorker[] = [];
  private queue: PoolTask[] = [];
  private nextId = 0;
  private dispatchScheduled = false;
  private failure: Error | null = null;

  /**
   * @throws RangeError if `maxWorkers` is not a positive integer, or if
   * `taskTimeoutMs` is not a positive number up to 2147483647.
   * @throws TypeError if a URL is relative and the global scope has no `location`.
   */
  constructor(options: EdgeWorkerPoolOptions) {
    const base = globalThis.location?.href;
    this.workerUrl = new URL(options.workerUrl, base);
    this.wasmUrl = new URL(options.wasmUrl, base).href;
    this.maxWorkers = options.maxWorkers ?? defaultMaxWorkers();
    if (!Number.isInteger(this.maxWorkers) || this.maxWorkers < 1) {
      throw new RangeError(
        `EdgeWorkerPool: maxWorkers must be a positive integer, but got ${this.maxWorkers}`,
      );
    }
    this.taskTimeoutMs = options.taskTimeoutMs;
    if (
      this.taskTimeoutMs !== undefined &&
      !(this.taskTimeoutMs > 0 && this.taskTimeoutMs <= MAX_TIMEOUT_MS)
    ) {
      throw new RangeError(
        `EdgeWorkerPool: taskTimeoutMs must be a positive number up to ${MAX_TIMEOUT_MS}, but got ${this.taskTimeoutMs}`,
      );
    }
  }

  /**
   * Resolves with the position array of `new FastEdgesGeometry(geometry,
   * thresholdAngle, { precisionPoints })` for a geometry with this position
   * and index array, and with `computeBounds`, with its bounds.
   *
   * A failure of this task rejects only this promise. A failure of the pool
   * rejects every task.
   *
   * The pool copies the arrays when it posts the task to a worker, so keep
   * them unchanged until the promise settles. The edge tasks of one
   * synchronous batch start with the largest one, after the bounds tasks of
   * the batch.
   */
  generate(
    position: Float32Array,
    index: Uint16Array | Uint32Array | null,
    options: EdgeWorkerTaskOptions = {},
  ): Promise<EdgeWorkerResult> {
    const { thresholdAngle = 1, precisionPoints = 6, computeBounds = false, signal } = options;
    const thresholdDot = Math.cos(MathUtils.DEG2RAD * thresholdAngle);
    const precision = 10 ** precisionPoints;
    return this.enqueue(
      {
        answerType: "done",
        cost: index ? index.length : position.length / 3,
        createMessage: (id) => {
          const positionCopy = position.slice();
          const indexCopy = index?.slice() ?? null;
          return {
            message: {
              type: "task",
              id,
              position: positionCopy,
              index: indexCopy,
              thresholdDot,
              precision,
              computeBounds,
            },
            transfer: indexCopy ? [positionCopy.buffer, indexCopy.buffer] : [positionCopy.buffer],
          };
        },
      },
      signal,
      (answer: EdgeWorkerDoneMessage) => {
        const bounds = toBoundsResult(answer.bounds);
        return {
          position: answer.position,
          boundingBox: bounds?.boundingBox ?? null,
          boundingSphere: bounds?.boundingSphere ?? null,
        };
      },
    );
  }

  /**
   * Resolves with the values that `computeBoundingBox()` and
   * `computeBoundingSphere()` of three.js give for a geometry with this
   * position array, or with null when the array has less than one vertex.
   *
   * The task does not wait for the WASM module. A batch runs its bounds tasks
   * before its edge tasks. Failures, aborts, and the copy of the array work as
   * in {@link generate}.
   */
  async computeBounds(
    position: Float32Array,
    options: BoundsTaskOptions = {},
  ): Promise<GeometryBoundsResult | null> {
    const { bounds } = await this.enqueueBounds(position, () => position.slice(), options.signal);
    return bounds;
  }

  /**
   * Resolves with the geometry that `mergeGeometries(geometries)` of three.js
   * returns, or with null where it returns null, with the reason in the
   * console as three.js gives it. With `computeBounds`, the geometry has the
   * bounds that `computeBoundingBox()` and `computeBoundingSphere()` of
   * three.js give, except in the cases that {@link MergeTaskOptions} lists.
   *
   * The checks of three.js run in the call. The merge runs on the main thread
   * after the calling task, split into short tasks, so keep the geometries
   * unchanged until the promise settles. A worker computes the bounds: the
   * pool transfers the merged position array to it without a copy, and the
   * worker transfers the array back. The bounds task does not wait for the
   * WASM module, and runs before the edge tasks that wait for a worker. It
   * waits for a worker that an edge task holds. A failure of the pool, or an
   * abort of `options.signal`, rejects the merge, also before it starts.
   *
   * Rejects with a RangeError when `geometries` is empty.
   */
  async mergeGeometries(
    geometries: readonly BufferGeometry[],
    options: MergeTaskOptions = {},
  ): Promise<BufferGeometry | null> {
    if (geometries.length === 0) {
      throw new RangeError("EdgeWorkerPool: mergeGeometries() needs at least one geometry");
    }
    const { signal } = options;
    const checkpoint = () => {
      if (this.failure !== null) throw this.failure;
      signal?.throwIfAborted();
    };
    checkpoint();
    const layout = readMergeLayout(geometries);
    if (layout === null) return null;
    const arrays = await mergeInTasks(geometries, layout, checkpoint);
    const boundsAttribute = options.computeBounds === true ? readBoundsAttribute(layout) : -1;
    let bounds: GeometryBoundsResult | null = null;
    if (boundsAttribute >= 0) {
      const position = arrays.attributes[boundsAttribute] as Float32Array;
      const answer = await this.enqueueBounds(position, () => position, signal);
      arrays.attributes[boundsAttribute] = answer.position;
      bounds = answer.bounds;
    }
    const merged = buildMergedGeometry(layout, arrays);
    if (bounds !== null) {
      merged.boundingBox = bounds.boundingBox;
      merged.boundingSphere = bounds.boundingSphere;
    }
    return merged;
  }

  /** `toSend` returns the array to transfer when the pool posts the task. The worker transfers it back. */
  private enqueueBounds(
    position: Float32Array,
    toSend: () => Float32Array,
    signal: AbortSignal | undefined,
  ): Promise<{ bounds: GeometryBoundsResult | null; position: Float32Array }> {
    return this.enqueue(
      {
        answerType: "boundsDone",
        cost: position.length / 3,
        createMessage: (id) => {
          const sent = toSend();
          return {
            message: { type: "bounds", id, position: sent },
            transfer: [sent.buffer as ArrayBuffer],
          };
        },
      },
      signal,
      (answer: EdgeWorkerBoundsDoneMessage) => {
        if (answer.position === undefined) {
          throw new Error(
            "the worker returned no position array; the worker file may come from another version of the library",
          );
        }
        if (answer.bounds === null && answer.position.length >= 3) {
          throw new Error("the worker returned no bounds for a position array with a vertex");
        }
        return { bounds: toBoundsResult(answer.bounds), position: answer.position };
      },
    );
  }

  private enqueue<A extends TaskAnswer, T>(
    spec: Pick<PoolTask, "cost" | "createMessage"> & { answerType: A["type"] },
    signal: AbortSignal | undefined,
    toResult: (answer: A) => T,
  ): Promise<T> {
    if (this.failure !== null) return Promise.reject(this.failure);
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const queued = this.queue.indexOf(task);
        if (queued >= 0) this.queue.splice(queued, 1);
        task.reject(signal?.reason);
      };
      const task: PoolTask = {
        ...spec,
        id: this.nextId++,
        resolve: (answer) => {
          signal?.removeEventListener("abort", onAbort);
          // onMessage passes only an answer of answerType.
          resolve(toResult(answer as A));
        },
        reject: (reason) => {
          signal?.removeEventListener("abort", onAbort);
          reject(reason);
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.queue.push(task);
      if (!this.dispatchScheduled) {
        this.dispatchScheduled = true;
        queueMicrotask(() => {
          this.dispatchScheduled = false;
          this.dispatch();
        });
      }
    });
  }

  /**
   * Terminates the workers and rejects the pending tasks and every later task.
   */
  terminate(): void {
    this.fail(new Error("EdgeWorkerPool: the pool is terminated"));
  }

  private fail(error: Error): void {
    if (this.failure !== null) return;
    this.failure = error;
    for (const poolWorker of this.workers) {
      this.clearTimer(poolWorker);
      poolWorker.worker.terminate();
      poolWorker.running?.reject(error);
    }
    for (const task of this.queue) task.reject(error);
    this.queue = [];
    this.workers.length = 0;
    this.idle.length = 0;
  }

  private dispatch(): void {
    if (this.failure !== null) return;
    // A body waits out of the view for its bounds. Among the edges, the largest geometry is the critical path of a batch.
    this.queue.sort(
      (a, b) =>
        Number(b.answerType === "boundsDone") - Number(a.answerType === "boundsDone") ||
        b.cost - a.cost ||
        a.id - b.id,
    );
    while (this.queue.length > 0) {
      let poolWorker = this.idle.pop();
      if (poolWorker === undefined && this.workers.length < this.maxWorkers) {
        try {
          poolWorker = this.spawn();
        } catch (error) {
          // A cross-origin workerUrl throws here, before any worker event could fail the pool.
          this.fail(
            new Error(
              `EdgeWorkerPool: the worker ${this.workerUrl.href} could not start: ${String(error)}`,
            ),
          );
          return;
        }
      }
      if (poolWorker === undefined) break;
      const task = this.queue.shift() as PoolTask;
      if (!this.post(poolWorker, task)) {
        this.dispatchAfterRejection();
        return;
      }
    }
  }

  private spawn(): PoolWorker {
    const worker = new Worker(this.workerUrl, { type: "module" });
    const poolWorker: PoolWorker = { worker, running: null, ready: false, timer: null };
    worker.onmessage = (event: MessageEvent<EdgeWorkerResponse>) => {
      this.onMessage(poolWorker, event.data);
    };
    worker.onerror = (event: ErrorEvent) => {
      this.fail(
        new Error(
          `EdgeWorkerPool: the worker ${this.workerUrl.href} failed: ${event.message || "load error"}`,
        ),
      );
    };
    worker.onmessageerror = () => {
      this.fail(new Error("EdgeWorkerPool: a worker message could not be deserialized"));
    };
    const init: EdgeWorkerInitMessage = { type: "init", wasmUrl: this.wasmUrl };
    worker.postMessage(init);
    this.workers.push(poolWorker);
    return poolWorker;
  }

  /** Returns false when the task rejected without reaching the worker. */
  private post(poolWorker: PoolWorker, task: PoolTask): boolean {
    try {
      const { message, transfer } = task.createMessage(task.id);
      poolWorker.worker.postMessage(message, transfer);
      poolWorker.running = task;
      if (poolWorker.ready) this.startTimer(poolWorker);
      return true;
    } catch (error) {
      // A copy for the message can fail to allocate. The worker received nothing, so it stays usable.
      this.idle.push(poolWorker);
      task.reject(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  }

  private startTimer(poolWorker: PoolWorker): void {
    const timeoutMs = this.taskTimeoutMs;
    if (timeoutMs === undefined) return;
    poolWorker.timer = setTimeout(() => this.replace(poolWorker, timeoutMs), timeoutMs);
  }

  private clearTimer(poolWorker: PoolWorker): void {
    if (poolWorker.timer !== null) clearTimeout(poolWorker.timer);
    poolWorker.timer = null;
  }

  /**
   * Only terminate() stops a WASM call. The timer starts after the module
   * loads, so a download slower than `taskTimeoutMs` does not start a loop of
   * replacements that each download the module again.
   */
  private replace(poolWorker: PoolWorker, timeoutMs: number): void {
    if (this.failure !== null) return;
    poolWorker.timer = null;
    poolWorker.worker.terminate();
    this.workers.splice(this.workers.indexOf(poolWorker), 1);
    poolWorker.running?.reject(
      new Error(`EdgeWorkerPool: a task ran longer than ${timeoutMs} ms, so its worker stopped`),
    );
    poolWorker.running = null;
    this.dispatchAfterRejection();
  }

  /**
   * The reactions to a rejection, such as an abort of the other tasks of a
   * merge, run in microtasks. The pool posts the next task in a
   * macrotask, after all of them.
   */
  private dispatchAfterRejection(): void {
    setTimeout(() => {
      if (this.queue.length > 0) this.dispatch();
    });
  }

  private onMessage(poolWorker: PoolWorker, message: EdgeWorkerResponse): void {
    // A message that arrives after the pool failed answers a task that the failure rejected.
    if (this.failure !== null) return;
    if (message.type === "initError") {
      this.fail(new Error(`EdgeWorkerPool: ${message.message}`));
      return;
    }
    if (message.type === "ready") {
      poolWorker.ready = true;
      if (poolWorker.running !== null) this.startTimer(poolWorker);
      return;
    }
    const task = poolWorker.running;
    if (task === null || task.id !== message.id) {
      this.fail(
        new Error(`EdgeWorkerPool: a worker answered task ${message.id}, which it does not run`),
      );
      return;
    }
    if (message.type !== "taskError" && message.type !== task.answerType) {
      this.fail(
        new Error(
          `EdgeWorkerPool: a worker answered task ${message.id} with "${message.type}" instead of "${task.answerType}"; the worker file may come from another version of the library`,
        ),
      );
      return;
    }
    this.clearTimer(poolWorker);
    poolWorker.running = null;
    this.idle.push(poolWorker);
    // After an abort, the promise is already rejected, and this result is discarded.
    if (message.type !== "taskError") {
      try {
        task.resolve(message);
      } catch (error) {
        // An answer that the pool cannot read would leave the task and the queue waiting forever.
        const failure = new Error(
          `EdgeWorkerPool: the answer of task ${message.id} could not be read: ${String(error)}`,
        );
        task.reject(failure);
        this.fail(failure);
        return;
      }
      if (this.queue.length > 0) this.dispatch();
    } else {
      task.reject(new Error(`EdgeWorkerPool: ${message.message}`));
      this.dispatchAfterRejection();
    }
  }
}
