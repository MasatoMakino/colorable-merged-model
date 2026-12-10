import { computeBounds } from "./computeBounds.js";
import { computeEdgesWasm, type EdgesWasmExports } from "./computeEdgesWasm.js";
import type {
  EdgeWorkerBoundsTaskMessage,
  EdgeWorkerRequest,
  EdgeWorkerResponse,
  EdgeWorkerTaskMessage,
} from "./messages.js";

export type EdgeWorkerPost = (message: EdgeWorkerResponse, transfer: Transferable[]) => void;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function loadEdgesWasm(wasmUrl: string): Promise<EdgesWasmExports> {
  let response: Response;
  try {
    response = await fetch(wasmUrl);
  } catch (error) {
    throw new Error(`EdgeWorker: failed to fetch ${wasmUrl}: ${errorMessage(error)}`);
  }
  if (!response.ok) {
    throw new Error(`EdgeWorker: failed to fetch ${wasmUrl} (HTTP ${response.status})`);
  }
  try {
    // instantiate() of the bytes, not instantiateStreaming(), accepts any MIME type of the server.
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return instance.exports as unknown as EdgesWasmExports;
  } catch (error) {
    throw new Error(`EdgeWorker: failed to instantiate ${wasmUrl}: ${errorMessage(error)}`);
  }
}

/**
 * The message loop of one edge worker. It runs one task at a time, because
 * the pool posts the next task only after the previous one settles.
 */
export class EdgeWorkerHandler {
  private wasm: Promise<EdgesWasmExports> | null = null;

  constructor(private readonly post: EdgeWorkerPost) {}

  handle(message: EdgeWorkerRequest): void {
    if (message.type === "init") {
      this.wasm = loadEdgesWasm(message.wasmUrl);
      // Registered before run() awaits the module, so "ready" precedes the answer of any edge task.
      this.wasm.then(
        () => this.post({ type: "ready" }, []),
        (error: unknown) => this.post({ type: "initError", message: errorMessage(error) }, []),
      );
      return;
    }
    if (message.type === "bounds") {
      // The bounds need no WASM module, so they do not wait for it to load.
      this.runBounds(message);
      return;
    }
    void this.run(message);
  }

  private runBounds(task: EdgeWorkerBoundsTaskMessage): void {
    try {
      const bounds = computeBounds(task.position);
      if (task.returnPosition === true) {
        this.post({ type: "boundsDone", id: task.id, bounds, position: task.position }, [
          task.position.buffer as ArrayBuffer,
        ]);
      } else {
        this.post({ type: "boundsDone", id: task.id, bounds }, []);
      }
    } catch (error) {
      this.post({ type: "taskError", id: task.id, message: errorMessage(error) }, []);
    }
  }

  private async run(task: EdgeWorkerTaskMessage): Promise<void> {
    if (this.wasm === null) {
      this.post({ type: "taskError", id: task.id, message: "EdgeWorker: no init message" }, []);
      return;
    }
    let wasm: EdgesWasmExports;
    try {
      wasm = await this.wasm;
    } catch {
      // The initError message reports this failure for every task of the worker.
      return;
    }
    try {
      const position = computeEdgesWasm(
        wasm,
        task.position,
        task.index,
        task.thresholdDot,
        task.precision,
      );
      const bounds = task.computeBounds ? computeBounds(position) : null;
      this.post({ type: "done", id: task.id, position, bounds }, [position.buffer]);
    } catch (error) {
      this.post({ type: "taskError", id: task.id, message: errorMessage(error) }, []);
    }
  }
}
