/** edges.wasm compiled with the release target of asconfig.json, as the package build does. */
export type EdgesWasmBinary = Uint8Array;

declare module "vitest" {
  export interface ProvidedContext {
    edgesWasm: EdgesWasmBinary;
  }
}
