import { inject, vi } from "vite-plus/test";
import { EdgeWorkerHandler } from "../src/edgeWorker/EdgeWorkerHandler.js";
import type { EdgeWorkerRequest } from "../src/edgeWorker/messages.js";
import type { EdgesWasmBinary } from "./providedContext.js";

/**
 * Moves each transferred typed array of a message to a new buffer, as
 * postMessage does. The structuredClone of jsdom would return arrays of
 * another realm, which toStrictEqual tells apart.
 */
function transferMessage<T extends object>(message: T, transfer: Transferable[]): T {
  const move = (value: unknown): unknown => {
    if (ArrayBuffer.isView(value)) {
      if (!transfer.includes(value.buffer as ArrayBuffer)) return value;
      const buffer = value.buffer as ArrayBuffer & { transfer(): ArrayBuffer };
      const TypedArray = value.constructor as new (buffer: ArrayBuffer) => ArrayBufferView;
      return new TypedArray(buffer.transfer());
    }
    if (Array.isArray(value)) return value.map(move);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, move(item)]));
    }
    return value;
  };
  return move(message) as T;
}

/**
 * Runs the worker message loop in the test thread, because jsdom has no
 * Worker. Messages move their transferred arrays and arrive in a later task,
 * as between threads.
 */
export class FakeEdgeWorker {
  static instances: FakeEdgeWorker[] = [];
  /** The first worker never answers a task, as a WASM call that does not return. */
  static stallFirstWorker = false;
  tasksReceived = 0;
  /** Drops every later task, as a WASM call that does not return. */
  stalls: boolean;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  private readonly handler = new EdgeWorkerHandler((message, transfer) => {
    const data = transferMessage(message, transfer);
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data } as MessageEvent);
    });
  });

  constructor(readonly url: URL) {
    if (url.pathname.endsWith("/cross-origin.js")) {
      throw new DOMException("the worker script is cross-origin", "SecurityError");
    }
    this.stalls = FakeEdgeWorker.stallFirstWorker && FakeEdgeWorker.instances.length === 0;
    FakeEdgeWorker.instances.push(this);
    if (url.pathname.endsWith("/missing.js")) {
      setTimeout(() => this.onerror?.({ message: "" } as ErrorEvent));
    }
  }

  postMessage(message: EdgeWorkerRequest, transfer: Transferable[] = []): void {
    const data = transferMessage(message, transfer);
    setTimeout(() => {
      if (this.terminated) return;
      if (data.type === "task") {
        this.tasksReceived++;
        if (this.stalls) return;
      }
      this.handler.handle(data);
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** The delay of a fetch of a URL under a `/slow/` directory. */
export const SLOW_FETCH_MS = 100;

/**
 * Installs FakeEdgeWorker and a fetch that serves the compiled module at any
 * URL that ends with `/edges.wasm`, and 404 elsewhere. A URL under a `/slow/`
 * directory answers after {@link SLOW_FETCH_MS}. Returns the fetched URLs.
 */
export function installFakeEdgeWorker(): string[] {
  FakeEdgeWorker.instances = [];
  FakeEdgeWorker.stallFirstWorker = false;
  const fetched: string[] = [];
  const wasm: EdgesWasmBinary = inject("edgesWasm");
  vi.stubGlobal("Worker", FakeEdgeWorker);
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    if (url.includes("/slow/")) await new Promise((resolve) => setTimeout(resolve, SLOW_FETCH_MS));
    return url.endsWith("/edges.wasm")
      ? new Response(wasm.slice())
      : new Response(null, { status: 404 });
  });
  return fetched;
}
