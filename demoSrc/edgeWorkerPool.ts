/// <reference types="vite-plus/client" />
import { EdgeWorkerPool } from "../src/index.js";
// The package name and the import suffixes are those of an app that uses Vite.
// Vite bundles the worker into one file and emits the WASM module as a file of its own.
import workerUrl from "@masatomakino/colorable-merged-model/edgeWorker/edgeWorker.js?worker&url";
import wasmUrl from "@masatomakino/colorable-merged-model/edgeWorker/edges.wasm?url&no-inline";

export { wasmUrl, workerUrl };

export const createEdgeWorkerPool = () => new EdgeWorkerPool({ workerUrl, wasmUrl });
