// The import loads the module to augment when vp check runs on this file alone, as in pre-commit.
import type {} from "vite-plus/test";

/** edges.wasm compiled with the release target of asconfig.json, as the package build does. */
export type EdgesWasmBinary = Uint8Array;

declare module "vite-plus/test" {
  export interface ProvidedContext {
    edgesWasm: EdgesWasmBinary;
  }
}
