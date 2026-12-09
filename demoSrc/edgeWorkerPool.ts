/// <reference types="vite-plus/client" />
import { EdgeWorkerPool } from "../src/index.js";
// Vite bundles the worker into one file and emits the WASM module as a file of its own,
// so both load from a static directory, as in an app that copies them to its public directory.
import workerUrl from "../src/edgeWorker/edgeWorker.ts?worker&url";
import wasmUrl from "../dist/edgeWorker/edges.wasm?url&no-inline";

export { wasmUrl, workerUrl };

export const createEdgeWorkerPool = () => new EdgeWorkerPool({ workerUrl, wasmUrl });
