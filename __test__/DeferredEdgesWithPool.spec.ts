import { BoxGeometry, type BufferGeometry, SphereGeometry, TorusKnotGeometry } from "three";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  ColorableMergedEdge,
  ColorableMergedView,
  EdgeWorkerPool,
  TweenableColorMap,
} from "../src";
import { FakeEdgeWorker, installFakeEdgeWorker } from "./FakeEdgeWorker.js";

describe("ColorableMergedView.mergeWithDeferredEdges with an edgeWorkerPool", () => {
  beforeEach(() => {
    installFakeEdgeWorker();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const createPool = (wasmUrl = "/lib/edges.wasm") =>
    new EdgeWorkerPool({ workerUrl: "/lib/edgeWorker.js", wasmUrl, maxWorkers: 2 });

  // Large sources go to the pool; the 12-triangle boxes stay on the main thread.
  const sources = (): BufferGeometry[] => [
    new BoxGeometry(1, 1, 1),
    new SphereGeometry(1, 48, 24).translate(3, 0, 0),
    new BoxGeometry(1, 1, 1).translate(6, 0, 0),
    new TorusKnotGeometry(1, 0.3, 64, 12).translate(9, 0, 0),
  ];

  const createView = async (edgeWorkerPool?: EdgeWorkerPool) => {
    const view = new ColorableMergedView({
      edgeOption: { color: [1, 1, 1, 1], useFastEdgesGeometry: true, edgeWorkerPool },
    });
    const edgeMap = new TweenableColorMap("colors");
    for (const [i, geometry] of sources().entries()) {
      edgeMap.add([1, 1, 1, 1], i);
      await view.edge?.geometryMerger.add(geometry, edgeMap, i);
    }
    return view;
  };

  test("the merged edges equal those of merge() without a pool, in add() order with the color index of each source, while the large sources go to the workers", async () => {
    const pool = createPool();
    const deferred = await createView(pool);
    await deferred.mergeWithDeferredEdges();
    const eager = await createView();
    await eager.merge();

    for (const name of ["position", ColorableMergedView.MODEL_INDEX]) {
      expect(deferred.edge?.geometry.getAttribute(name).array).toStrictEqual(
        eager.edge?.geometry.getAttribute(name).array,
      );
    }
    expect(deferred.edge?.parent).toBe(deferred);
    expect(FakeEdgeWorker.instances.length).toBeGreaterThan(0);
    pool.terminate();
  });

  test("a pool that fails to load rejects the merge and leaves the edge out of the view, with no fallback to the main thread", async () => {
    const view = await createView(createPool("/lib/missing.wasm"));

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("EdgeWorkerPool");
    expect(view.edge?.parent).toBeNull();
  });

  test("merge() generates on the main thread even with an edgeWorkerPool, so its result does not depend on the workers", async () => {
    const view = await createView(createPool("/lib/missing.wasm"));

    await view.merge();
    expect(view.edge?.parent).toBe(view);
    expect(FakeEdgeWorker.instances.length).toBe(0);
  });

  test("an edgeWorkerPool without useFastEdgesGeometry throws at construction, because the pool output is that of FastEdgesGeometry", () => {
    expect(
      () => new ColorableMergedEdge({ color: [1, 1, 1, 1], edgeWorkerPool: createPool() }),
    ).toThrow("useFastEdgesGeometry");
  });
});
