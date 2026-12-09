import asc from "assemblyscript/asc";
import type { TestProject } from "vite-plus/test/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** edges.wasm compiled with the release target of asconfig.json, as the package build does. */
    edgesWasm: Uint8Array;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  let binary: Uint8Array | null = null;
  const messages: string[] = [];
  const { error } = await asc.main(["assembly/edges.ts", "--target", "release"], {
    writeFile: (filename, contents) => {
      if (filename.endsWith(".wasm") && contents instanceof Uint8Array) binary = contents;
    },
    stderr: {
      write: (chunk) => {
        messages.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk));
      },
    },
  });
  if (error !== null || binary === null) {
    throw new Error(`asc failed: ${error?.message ?? "no binary"}\n${messages.join("")}`);
  }
  project.provide("edgesWasm", binary);
}
