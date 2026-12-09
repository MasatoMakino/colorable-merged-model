import { Box3, MathUtils, Sphere, Vector3 } from "three";
import type {
  EdgeBounds,
  EdgeWorkerInitMessage,
  EdgeWorkerResponse,
  EdgeWorkerTaskMessage,
} from "./edgeWorker/messages.js";

export interface EdgeWorkerPoolOptions {
  /** URL of `edgeWorker.js`, loaded as a module worker. A relative URL resolves against the document. */
  workerUrl: string | URL;
  /** URL of `edges.wasm`. A relative URL resolves against the document, not against the worker. */
  wasmUrl: string | URL;
  /** Upper bound of live workers. Defaults to `min(2, hardwareConcurrency - 1)`, and at least 1. */
  maxWorkers?: number;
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

interface EdgeTask {
  id: number;
  cost: number;
  position: Float32Array;
  index: Uint16Array | Uint32Array | null;
  thresholdDot: number;
  precision: number;
  computeBounds: boolean;
  resolve: (result: EdgeWorkerResult) => void;
  reject: (error: Error) => void;
}

function toResult(position: Float32Array, bounds: EdgeBounds | null): EdgeWorkerResult {
  if (bounds === null) return { position, boundingBox: null, boundingSphere: null };
  return {
    position,
    boundingBox: new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max)),
    boundingSphere: new Sphere(new Vector3(...bounds.center), bounds.radius),
  };
}

interface PoolWorker {
  worker: Worker;
  running: EdgeTask | null;
}

function defaultMaxWorkers(): number {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 2;
  return Math.max(1, Math.min(2, cores - 1));
}

/**
 * A bounded pool of workers that generate edges with a WASM module.
 *
 * Each worker owns one WASM instance, so the pool needs no SharedArrayBuffer
 * and no cross-origin isolation. The workers start at the first task. An idle
 * worker keeps the largest memory that it has used: call {@link terminate}
 * when no more edges are expected.
 *
 * When a worker or the WASM module fails to load, a worker fails while it
 * runs, or a worker sends a message that the pool cannot match, the pool
 * rejects every pending task, terminates its workers, and rejects every later
 * task.
 */
export class EdgeWorkerPool {
  readonly maxWorkers: number;
  private readonly workerUrl: URL;
  private readonly wasmUrl: string;
  private readonly workers: PoolWorker[] = [];
  private readonly idle: PoolWorker[] = [];
  private queue: EdgeTask[] = [];
  private nextId = 0;
  private dispatchScheduled = false;
  private failure: Error | null = null;

  /**
   * @throws RangeError if `maxWorkers` is not a positive integer.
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
   * them unchanged until the promise settles. The tasks of one synchronous
   * batch start with the largest one.
   */
  generate(
    position: Float32Array,
    index: Uint16Array | Uint32Array | null,
    thresholdAngle = 1,
    precisionPoints = 6,
    computeBounds = false,
  ): Promise<EdgeWorkerResult> {
    if (this.failure !== null) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.queue.push({
        id: this.nextId++,
        cost: index ? index.length : position.length / 3,
        position,
        index,
        thresholdDot: Math.cos(MathUtils.DEG2RAD * thresholdAngle),
        precision: 10 ** precisionPoints,
        computeBounds,
        resolve,
        reject,
      });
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
    // The largest geometry is the critical path of a batch.
    this.queue.sort((a, b) => b.cost - a.cost || a.id - b.id);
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
      const task = this.queue.shift() as EdgeTask;
      this.post(poolWorker, task);
    }
  }

  private spawn(): PoolWorker {
    const worker = new Worker(this.workerUrl, { type: "module" });
    const poolWorker: PoolWorker = { worker, running: null };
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

  private post(poolWorker: PoolWorker, task: EdgeTask): void {
    try {
      // Transfer copies, so the caller keeps its arrays.
      const position = task.position.slice();
      const index = task.index?.slice() ?? null;
      const message: EdgeWorkerTaskMessage = {
        type: "task",
        id: task.id,
        position,
        index,
        thresholdDot: task.thresholdDot,
        precision: task.precision,
        computeBounds: task.computeBounds,
      };
      poolWorker.worker.postMessage(
        message,
        index ? [position.buffer, index.buffer] : [position.buffer],
      );
      poolWorker.running = task;
    } catch (error) {
      // The copy can fail to allocate. The worker received nothing, so it stays usable.
      this.idle.push(poolWorker);
      task.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private onMessage(poolWorker: PoolWorker, message: EdgeWorkerResponse): void {
    // A message that arrives after the pool failed answers a task that the failure rejected.
    if (this.failure !== null) return;
    if (message.type === "initError") {
      this.fail(new Error(`EdgeWorkerPool: ${message.message}`));
      return;
    }
    const task = poolWorker.running;
    if (task === null || task.id !== message.id) {
      this.fail(
        new Error(`EdgeWorkerPool: a worker answered task ${message.id}, which it does not run`),
      );
      return;
    }
    poolWorker.running = null;
    this.idle.push(poolWorker);
    if (message.type === "done") {
      task.resolve(toResult(message.position, message.bounds));
    } else {
      task.reject(new Error(`EdgeWorkerPool: ${message.message}`));
    }
    if (this.queue.length > 0) this.dispatch();
  }
}
