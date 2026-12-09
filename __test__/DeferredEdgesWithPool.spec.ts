import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  SphereGeometry,
  TorusKnotGeometry,
  Vector3,
} from "three";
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

  // Without computeBoundsInWorker, the view uses the default of the option.
  const createView = async (
    edgeWorkerPool?: EdgeWorkerPool,
    {
      computeBoundsInWorker,
      geometries = sources(),
      edgeDetail,
    }: { computeBoundsInWorker?: boolean; geometries?: BufferGeometry[]; edgeDetail?: number } = {},
  ) => {
    const view = new ColorableMergedView({
      edgeOption: {
        color: [1, 1, 1, 1],
        useFastEdgesGeometry: true,
        edgeWorkerPool,
        computeBoundsInWorker,
        edgeDetail,
      },
    });
    const edgeMap = new TweenableColorMap("colors");
    for (const [i, geometry] of geometries.entries()) {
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

  test("the pool applies the edgeDetail of the edge option, as merge() does", async () => {
    const pool = createPool();
    const deferred = await createView(pool, { edgeDetail: 30 });
    await deferred.mergeWithDeferredEdges();
    const eager = await createView(undefined, { edgeDetail: 30 });
    await eager.merge();

    expect(deferred.edge?.geometry.getAttribute("position").array).toStrictEqual(
      eager.edge?.geometry.getAttribute("position").array,
    );
    pool.terminate();
  });

  test("a large source with an interleaved position stays on the main thread, because the pool reads a plain position array", async () => {
    const interleavedKnot = () => {
      const geometry = new TorusKnotGeometry(1, 0.3, 64, 12);
      const position = geometry.getAttribute("position");
      const data = new Float32Array(position.count * 4);
      for (let i = 0; i < position.count; i++) {
        data.set([position.getX(i), position.getY(i), position.getZ(i)], i * 4);
      }
      geometry.setAttribute(
        "position",
        new InterleavedBufferAttribute(new InterleavedBuffer(data, 4), 3, 0),
      );
      return geometry;
    };
    const pool = createPool();
    const deferred = await createView(pool, { geometries: [interleavedKnot()] });
    await deferred.mergeWithDeferredEdges();
    const eager = await createView(undefined, { geometries: [interleavedKnot()] });
    await eager.merge();

    expect(deferred.edge?.geometry.getAttribute("position").array).toStrictEqual(
      eager.edge?.geometry.getAttribute("position").array,
    );
    expect(FakeEdgeWorker.instances.length).toBe(0);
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

  test("with a pool, the deferred edges carry a boundingBox equal to computeBoundingBox() and a boundingSphere that encloses every vertex, so the first render computes neither", async () => {
    const pool = createPool();
    const view = await createView(pool);
    await view.mergeWithDeferredEdges();
    const geometry = view.edge?.geometry as BufferGeometry;
    const { boundingBox, boundingSphere } = geometry;

    const expected = new BufferGeometry();
    expected.setAttribute("position", geometry.getAttribute("position"));
    expected.computeBoundingBox();
    expect(boundingBox).toEqual(expected.boundingBox);
    const position = geometry.getAttribute("position");
    const vertex = new Vector3();
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i);
      expect(boundingSphere?.distanceToPoint(vertex)).toBeLessThanOrEqual(1e-9);
    }
    pool.terminate();
  });

  test("the boundingSphere has the center of computeBoundingSphere(), because three.js draws transparent objects in the order of that center, so the body and the edge keep their draw order", async () => {
    const pool = createPool();
    const view = await createView(pool);
    await view.mergeWithDeferredEdges();
    const geometry = view.edge?.geometry as BufferGeometry;

    const expected = new BufferGeometry();
    expected.setAttribute("position", geometry.getAttribute("position"));
    expected.computeBoundingSphere();
    expect(geometry.boundingSphere?.center).toEqual(expected.boundingSphere?.center);
    pool.terminate();
  });

  test("a source without edges does not pull the boundingSphere to the origin", async () => {
    const pool = createPool();
    const empty = new BufferGeometry();
    empty.setAttribute("position", new Float32BufferAttribute([], 3));
    const view = await createView(pool, {
      geometries: [
        new TorusKnotGeometry(1, 0.3, 64, 12).translate(20, 0, 0),
        empty,
        new BoxGeometry(1, 1, 1).translate(25, 0, 0),
      ],
    });
    await view.mergeWithDeferredEdges();
    expect(view.edge?.geometry.boundingSphere?.containsPoint(new Vector3())).toBe(false);
    pool.terminate();
  });

  test("computeBoundsInWorker: false leaves the bounds to three.js", async () => {
    const pool = createPool();
    const view = await createView(pool, { computeBoundsInWorker: false });
    await view.mergeWithDeferredEdges();
    expect(view.edge?.geometry.boundingBox).toBeNull();
    expect(view.edge?.geometry.boundingSphere).toBeNull();
    pool.terminate();
  });

  test("when a pool task fails, the merge rejects, and its tasks that wait for a worker leave the pool, so the next user of the pool does not wait for them", async () => {
    const pool = new EdgeWorkerPool({
      workerUrl: "/lib/edgeWorker.js",
      wasmUrl: "/lib/edges.wasm",
      maxWorkers: 1,
    });
    // The largest source runs first. An index far beyond the position array makes the WASM module trap.
    const broken = new BufferGeometry();
    broken.setAttribute("position", new BoxGeometry().getAttribute("position"));
    const index = Array.from({ length: 30000 }, () => 0);
    index[index.length - 1] = 0x0fffffff;
    broken.setIndex(index);
    const view = await createView(pool, {
      geometries: [broken, new SphereGeometry(1, 48, 24), new TorusKnotGeometry(1, 0.3, 64, 12)],
    });

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("EdgeWorkerPool");
    await pool.generate(new BoxGeometry().getAttribute("position").array as Float32Array, null);
    expect(FakeEdgeWorker.instances[0].tasksReceived).toBe(2);
    pool.terminate();
  });

  test("when a pool task times out, the merge rejects, and its tasks that wait for a worker leave the pool, so the next worker serves the next user first", async () => {
    FakeEdgeWorker.stallFirstWorker = true;
    const pool = new EdgeWorkerPool({
      workerUrl: "/lib/edgeWorker.js",
      wasmUrl: "/lib/edges.wasm",
      maxWorkers: 1,
      taskTimeoutMs: 50,
    });
    const view = await createView(pool, {
      geometries: [
        new SphereGeometry(1, 48, 24),
        new TorusKnotGeometry(1, 0.3, 64, 12),
        new SphereGeometry(1, 32, 16),
      ],
    });

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow("longer than 50 ms");
    await pool.generate(new BoxGeometry().getAttribute("position").array as Float32Array, null);
    expect(FakeEdgeWorker.instances[1].tasksReceived).toBe(1);
    pool.terminate();
  });

  test("a source that throws when the merge reads it rejects the merge before any task enters the pool, so no work outlives the merge", async () => {
    const pool = createPool();
    const unreadable = new BoxGeometry().toNonIndexed();
    const view = await createView(pool, {
      geometries: [new SphereGeometry(1, 48, 24), unreadable],
    });
    unreadable.deleteAttribute("position");

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow(TypeError);
    expect(FakeEdgeWorker.instances).toHaveLength(0);
    pool.terminate();
  });

  test("an edgeWorkerPool without useFastEdgesGeometry throws at construction, because the pool output is that of FastEdgesGeometry", () => {
    expect(
      () => new ColorableMergedEdge({ color: [1, 1, 1, 1], edgeWorkerPool: createPool() }),
    ).toThrow("useFastEdgesGeometry");
  });
});
