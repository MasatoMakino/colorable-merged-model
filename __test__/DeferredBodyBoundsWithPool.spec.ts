import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  Group,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { ColorableMergedView, EdgeWorkerPool, TweenableColorMap } from "../src";
import { FakeEdgeWorker, installFakeEdgeWorker } from "./FakeEdgeWorker.js";

describe("ColorableMergedView.mergeWithDeferredEdges with a body edgeWorkerPool", () => {
  beforeEach(() => {
    installFakeEdgeWorker();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const createPool = (workerUrl = "/lib/edgeWorker.js") =>
    new EdgeWorkerPool({ workerUrl, wasmUrl: "/lib/edges.wasm", maxWorkers: 2 });

  const sources = (): BufferGeometry[] => [
    new SphereGeometry(1, 48, 24).translate(3, -1, 0),
    new TorusKnotGeometry(1, 0.3, 64, 12).translate(-2, 4, 1),
  ];

  const createView = async (
    edgeWorkerPool?: EdgeWorkerPool,
    {
      computeBoundsInWorker,
      geometries = sources(),
    }: { computeBoundsInWorker?: boolean; geometries?: BufferGeometry[] } = {},
  ) => {
    const view = new ColorableMergedView({
      bodyOption: { color: [1, 1, 1, 1], edgeWorkerPool, computeBoundsInWorker },
    });
    const bodyMap = new TweenableColorMap("colors");
    for (const [i, geometry] of geometries.entries()) {
      bodyMap.add([1, 1, 1, 1], i);
      await view.body?.geometryMerger.add(geometry, bodyMap, i);
    }
    return view;
  };

  test("the body bounds equal those of computeBoundingBox() and computeBoundingSphere(), because three.js draws transparent objects in the order of the sphere center", async () => {
    const pool = createPool();
    const view = await createView(pool);
    await view.mergeWithDeferredEdges();
    const geometry = view.body?.geometry as BufferGeometry;
    const expected = geometry.clone();
    expected.computeBoundingBox();
    expected.computeBoundingSphere();

    expect(geometry.boundingBox).toEqual(expected.boundingBox);
    expect(geometry.boundingSphere).toEqual(expected.boundingSphere);
    pool.terminate();
  });

  test("the body geometry of the deferred merge equals that of merge(), with the model index attribute, so both methods render the same body", async () => {
    const pool = createPool();
    const deferred = await createView(pool);
    const synchronous = await createView(pool);
    await deferred.mergeWithDeferredEdges();
    await synchronous.merge();
    const describeBody = (geometry: BufferGeometry) => ({
      index: geometry.index?.array,
      attributes: Object.entries(geometry.attributes).map(([name, attribute]) => [
        name,
        attribute.array,
        attribute.itemSize,
        attribute.normalized,
      ]),
    });

    expect(describeBody(deferred.body?.geometry as BufferGeometry)).toEqual(
      describeBody(synchronous.body?.geometry as BufferGeometry),
    );
    pool.terminate();
  });

  test("the body leaves the view in the call and merges after the calling task, so the call does not hold the main thread for the merge and no render shows the body without bounds", async () => {
    const pool = createPool();
    const view = await createView(pool);
    let sphereOnReturn: unknown = null;
    view.body?.addEventListener("added", () => {
      sphereOnReturn = view.body?.geometry.boundingSphere;
    });
    const merged = view.mergeWithDeferredEdges();

    expect(view.body?.geometry.getAttribute("position")).toBeUndefined();
    expect(view.body?.parent).toBeNull();
    await merged;
    expect(view.body?.parent).toBe(view);
    expect(sphereOnReturn).not.toBeNull();
    pool.terminate();
  });

  test("merge() does not use the pool for the body, so it works without the worker files", async () => {
    const view = await createView(createPool("/lib/missing.js"));

    const merged = view.merge();
    expect(view.body?.geometry.getAttribute("position")).toBeDefined();
    await merged;
    expect(view.body?.parent).toBe(view);
    expect(view.body?.geometry.boundingSphere).toBeNull();
    expect(FakeEdgeWorker.instances).toHaveLength(0);
  });

  test("computeBoundsInWorker: false merges the body in the call and keeps it in the view, so the app can opt out of the deferred body, and three.js computes the bounds", async () => {
    const pool = createPool();
    const view = await createView(pool, { computeBoundsInWorker: false });
    const merged = view.mergeWithDeferredEdges();

    expect(view.body?.geometry.getAttribute("position")).toBeDefined();
    expect(view.body?.parent).toBe(view);
    await merged;
    expect(view.body?.geometry.boundingSphere).toBeNull();
    expect(FakeEdgeWorker.instances).toHaveLength(0);
    pool.terminate();
  });

  // A quantized position, as in a glTF file: the merged attribute keeps its array type and normalization.
  const quantized = (): BufferGeometry => {
    const geometry = new BoxGeometry(1, 1, 1);
    const position = geometry.getAttribute("position");
    const data = Int16Array.from(position.array, (value) => Math.round(value * 32767));
    geometry.setAttribute("position", new BufferAttribute(data, 3, true));
    return geometry;
  };
  const morphed = (): BufferGeometry => {
    const geometry = new BoxGeometry(1, 1, 1);
    geometry.morphAttributes.position = [geometry.getAttribute("position").clone()];
    return geometry;
  };

  test.each([
    ["morph targets", morphed],
    ["a normalized Int16Array position", quantized],
  ])(
    "a body with %s returns to the view without bounds, and three.js computes them, because the worker reads the plain position array only",
    async (_, create) => {
      const pool = createPool();
      const view = await createView(pool, { geometries: [create(), create()] });

      await view.mergeWithDeferredEdges();
      expect(view.body?.parent).toBe(view);
      expect(view.body?.geometry.boundingSphere).toBeNull();
      pool.terminate();
    },
  );

  test("when the pool rejects, the merge rejects and the body stays out of the view, with no fallback to the merge of three.js", async () => {
    const pool = createPool();
    pool.terminate();
    const view = await createView(pool);

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("EdgeWorkerPool");
    expect(view.body?.parent).toBeNull();
    // The merger settles, so a retry does not merge the released sources into an empty body.
    expect(view.body?.geometryMerger.isMergePending).toBe(false);
    await expect(view.body?.geometryMerger.merge()).rejects.toThrow("has settled");
  });

  test("when the deferred body merge fails, the merge rejects and the body stays out of the view, so no render shows a body without a merged geometry", async () => {
    const pool = createPool();
    const withoutNormal = new BoxGeometry();
    withoutNormal.deleteAttribute("normal");
    const view = await createView(pool, { geometries: [new BoxGeometry(), withoutNormal] });

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("cannot be merged");
    expect(view.body?.parent).toBeNull();
    expect(view.body?.geometryMerger.isMergePending).toBe(false);
    await expect(view.body?.geometryMerger.merge()).rejects.toThrow("has settled");
    pool.terminate();
  });

  test.each([
    ["the edge returns first", false],
    ["the body returns first", true],
  ])(
    "the body and the edge return to their places among the children when %s, because with sortObjects false the renderer draws the children in their order",
    async (_, edgeUsesPool) => {
      // When the edge uses the pool, the edges hold two workers while they wait for the slow
      // module. The bounds task of the body runs in the third worker, so the body returns first.
      const pool = new EdgeWorkerPool({
        workerUrl: "/lib/edgeWorker.js",
        wasmUrl: "/slow/edges.wasm",
        maxWorkers: 3,
      });
      const view = new ColorableMergedView({
        bodyOption: { color: [1, 1, 1, 1], edgeWorkerPool: pool },
        edgeOption: {
          color: [1, 1, 1, 1],
          useFastEdgesGeometry: true,
          edgeWorkerPool: edgeUsesPool ? pool : undefined,
        },
      });
      const colors = new TweenableColorMap("colors");
      for (const [i, geometry] of sources().entries()) {
        colors.add([1, 1, 1, 1], i);
        await view.body?.geometryMerger.add(geometry, colors, i);
        await view.edge?.geometryMerger.add(geometry, colors, i);
      }
      // A child that the app added after the body and the edge also keeps its place.
      const appChild = new Group();
      view.add(appChild);
      const returned: string[] = [];
      view.body?.addEventListener("added", () => returned.push("body"));
      view.edge?.addEventListener("added", () => returned.push("edge"));

      await view.mergeWithDeferredEdges();
      expect(returned[0]).toBe(edgeUsesPool ? "body" : "edge");
      expect(view.children).toEqual([view.body, view.edge, appChild]);
      pool.terminate();
    },
  );

  test("add() and a second view merge reject until the body merges, because the pending merge still reads the source geometries", async () => {
    const pool = createPool();
    const view = await createView(pool);
    const merged = view.mergeWithDeferredEdges();

    expect(view.body?.geometryMerger.isMergePending).toBe(true);
    await expect(
      view.body?.geometryMerger.add(new BoxGeometry(), new TweenableColorMap("colors"), 0),
    ).rejects.toThrow("pending");
    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("pending");
    await merged;
    expect(view.body?.parent).toBe(view);
    pool.terminate();
  });
});
