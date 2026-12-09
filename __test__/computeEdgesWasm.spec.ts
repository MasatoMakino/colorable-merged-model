import {
  BoxGeometry,
  type BufferGeometry,
  MathUtils,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { describe, expect, inject, it } from "vite-plus/test";
import { FastEdgesGeometry } from "../src";
import { computeEdgesWasm, type EdgesWasmExports } from "../src/edgeWorker/computeEdgesWasm.js";

function mergedBoxes(count: number): BufferGeometry {
  const boxes: BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const box = new BoxGeometry(1, 1, 1);
    box.translate((i % 37) * 1.5, ((i / 37) | 0) % 37, (i / 1369) | 0);
    box.deleteAttribute("uv");
    box.deleteAttribute("normal");
    boxes.push(box);
  }
  const merged = mergeGeometries(boxes);
  if (merged === null) throw new Error("mergeGeometries failed");
  return merged;
}

async function instantiate(): Promise<EdgesWasmExports> {
  const { instance } = await WebAssembly.instantiate(inject("edgesWasm"));
  return instance.exports as unknown as EdgesWasmExports;
}

function generate(
  wasm: EdgesWasmExports,
  geometry: BufferGeometry,
  thresholdAngle: number,
): Float32Array {
  return computeEdgesWasm(
    wasm,
    geometry.getAttribute("position").array as Float32Array,
    (geometry.getIndex()?.array ?? null) as Uint16Array | Uint32Array | null,
    Math.cos(MathUtils.DEG2RAD * thresholdAngle),
    10 ** 6,
  );
}

describe("computeEdgesWasm", () => {
  const cases: [string, BufferGeometry, number][] = [
    ["a Uint16 index", new BoxGeometry(1, 1, 1, 3, 3, 3), 7],
    ["a Uint32 index", mergedBoxes(6000), 7],
    ["a smooth sphere at 1 degree", new SphereGeometry(1, 128, 128), 1],
    ["a torus knot at 0.25 degrees", new TorusKnotGeometry(1, 0.3, 200, 32), 0.25],
    ["no index", new TorusKnotGeometry(1, 0.3, 100, 16).toNonIndexed(), 7],
  ];

  it.each(cases)(
    "the WASM port generates the position array of FastEdgesGeometry bit for bit, including the segment order, for %s, so the pool output can replace the main-thread output",
    async (_, geometry, thresholdAngle) => {
      const wasm = await instantiate();
      const expected = new FastEdgesGeometry(geometry, thresholdAngle).getAttribute("position")
        .array as Float32Array;
      expect(generate(wasm, geometry, thresholdAngle)).toStrictEqual(expected);
    },
  );

  it("one instance gives the same output for every construction in any size order, because a worker reuses its instance and its grown memory", async () => {
    const wasm = await instantiate();
    const geometries = cases.map(([, geometry, thresholdAngle]) => ({ geometry, thresholdAngle }));
    for (const { geometry, thresholdAngle } of [...geometries, ...geometries.reverse()]) {
      const expected = new FastEdgesGeometry(geometry, thresholdAngle).getAttribute("position")
        .array as Float32Array;
      expect(generate(wasm, geometry, thresholdAngle)).toStrictEqual(expected);
    }
  });
});
