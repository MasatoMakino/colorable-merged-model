import {
  BoxGeometry,
  type BufferGeometry,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  TorusKnotGeometry,
  Vector3,
} from "three";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  ColorableMergedEdge,
  type ColorableMergedEdgeClass,
  ColorableMergedView,
  EdgeWorkerPool,
  type IColorableMergedEdge,
  TweenableColorMap,
} from "../src/index.js";
import { ColorableMergedAnalyticEdge } from "../src/webgpu/index.js";
import type { SegmentTextureGeometry } from "../src/webgpu/SegmentTextureGeometry.js";
import { FakeEdgeWorker, installFakeEdgeWorker } from "./FakeEdgeWorker.js";

const createRowOfBoxes = (count: number): BufferGeometry[] =>
  Array.from({ length: count }, (_, i) => new BoxGeometry(1, 1, 1).translate(i * 2, 0, 0));

interface ViewSources {
  body?: BufferGeometry[];
  edge: BufferGeometry[];
}

const createView = async <Edge extends IColorableMergedEdge>(
  edgeClass: ColorableMergedEdgeClass<Edge>,
  { body = [], edge }: ViewSources,
  method: "merge" | "mergeWithDeferredEdges" = "merge",
  edgeWorkerPool?: EdgeWorkerPool,
) => {
  const color: [number, number, number, number] = [1, 1, 1, 1];
  const view = new ColorableMergedView({
    bodyOption: body.length > 0 ? { color } : undefined,
    edgeOption: { color, useFastEdgesGeometry: true, edgeWorkerPool },
    edgeClass,
  });
  const colors = new TweenableColorMap("colors");
  colors.add(color, 0);
  for (const geometry of body) await view.body?.geometryMerger.add(geometry.clone(), colors, 0);
  for (const geometry of edge) await view.edge?.geometryMerger.add(geometry.clone(), colors, 0);
  await view[method]();
  view.updateMatrixWorld();
  return { view, edge: view.edge as Edge };
};

const geometryOf = (edge: ColorableMergedAnalyticEdge) => edge.geometry as SegmentTextureGeometry;

const createCamera = (position: Vector3, target: Vector3) => {
  const camera = new PerspectiveCamera(45, 1, 0.1, 10000);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
};

const countDrawnChunks = (edge: ColorableMergedAnalyticEdge, camera: PerspectiveCamera): number => {
  edge.onBeforeRender(undefined, new Scene(), camera);
  return geometryOf(edge).instanceCount;
};

describe("ColorableMergedAnalyticEdge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is the edge of a view that takes it as edgeClass, and the default stays ColorableMergedEdge, so each view selects how its lines are drawn", async () => {
    const { view, edge } = await createView(ColorableMergedAnalyticEdge, {
      edge: createRowOfBoxes(1),
    });
    expect(edge).toBeInstanceOf(ColorableMergedAnalyticEdge);
    expect(edge.parent).toBe(view);
    expectTypeOf(view.edge).toEqualTypeOf<ColorableMergedAnalyticEdge | undefined>();

    const defaultView = new ColorableMergedView({ edgeOption: { color: [1, 1, 1, 1] } });
    expect(defaultView.edge).toBeInstanceOf(ColorableMergedEdge);
    expectTypeOf(defaultView.edge).toEqualTypeOf<ColorableMergedEdge | undefined>();
  });

  it("gives the raycast results of ColorableMergedEdge, so a view can change its edgeClass without a change of the picking", async () => {
    const sources = { edge: createRowOfBoxes(30) };
    const { edge } = await createView(ColorableMergedAnalyticEdge, sources);
    const { edge: reference } = await createView(ColorableMergedEdge, sources);
    const raycaster = new Raycaster(new Vector3(40.52, 0.3, 10), new Vector3(0, 0, -1));
    raycaster.params.Line.threshold = 0.05;

    const summarize = (target: IColorableMergedEdge) =>
      raycaster
        .intersectObject(target)
        .map(({ distance, index, point }) => ({ distance, index, point: point.toArray() }));
    expect(summarize(reference)).not.toHaveLength(0);
    expect(summarize(edge)).toStrictEqual(summarize(reference));
    expect(raycaster.intersectObject(edge)[0].object).toBe(edge);
  });

  it("has no raycast result before the merge, so picking works while the edges are pending", () => {
    const edge = new ColorableMergedAnalyticEdge({ color: [1, 1, 1, 1] });
    const raycaster = new Raycaster(new Vector3(0, 0, 10), new Vector3(0, 0, -1));
    expect(raycaster.intersectObject(edge)).toStrictEqual([]);
  });

  it("mergeWithDeferredEdges() gives the segments of merge(), so both render the same lines", async () => {
    const sources = { edge: createRowOfBoxes(50) };
    const { edge: merged } = await createView(ColorableMergedAnalyticEdge, sources);
    const { view, edge: deferred } = await createView(
      ColorableMergedAnalyticEdge,
      sources,
      "mergeWithDeferredEdges",
    );
    const texels = (edge: ColorableMergedAnalyticEdge) =>
      geometryOf(edge).segmentTexture.image.data as Float32Array;
    expect(deferred.parent).toBe(view);
    expect(texels(deferred)).toStrictEqual(texels(merged));
    expect(geometryOf(deferred).boundingBox).toStrictEqual(geometryOf(merged).boundingBox);
  });

  it("with an edgeWorkerPool, mergeWithDeferredEdges() gives the segments and the bounds of merge(), so the pool changes neither the lines nor their draw order", async () => {
    installFakeEdgeWorker();
    const pool = new EdgeWorkerPool({
      workerUrl: "/lib/edgeWorker.js",
      wasmUrl: "/lib/edges.wasm",
    });
    const sources = {
      edge: [new TorusKnotGeometry(1, 0.3, 64, 12).translate(5, 0, 0), ...createRowOfBoxes(2)],
    };
    const { edge: merged } = await createView(ColorableMergedAnalyticEdge, sources);
    const { edge: deferred } = await createView(
      ColorableMergedAnalyticEdge,
      sources,
      "mergeWithDeferredEdges",
      pool,
    );
    pool.terminate();
    expect(FakeEdgeWorker.instances).not.toHaveLength(0);
    const describeGeometry = (edge: ColorableMergedAnalyticEdge) => ({
      texels: geometryOf(edge).segmentTexture.image.data,
      boundingBox: geometryOf(edge).boundingBox,
      boundingSphere: geometryOf(edge).boundingSphere,
    });
    expect(describeGeometry(deferred)).toStrictEqual(describeGeometry(merged));
  });

  // Discard condition: the texture and the draw call are larger than the segments. Remove this test
  // when they cover only the texels that hold a segment.
  it("marks the texels after the last segment, so the shader draws no dot at the origin", async () => {
    const { edge } = await createView(ColorableMergedAnalyticEdge, { edge: createRowOfBoxes(1) });
    const texels = geometryOf(edge).segmentTexture.image.data as Float32Array;
    const modelIndexes = texels.filter((_, i) => i % 4 === 3);
    const pointCount = 12 * 2;
    expect(modelIndexes.subarray(0, pointCount).every((index) => index >= 0)).toBe(true);
    expect(modelIndexes.subarray(pointCount).every((index) => index < 0)).toBe(true);
  });

  it("takes the center of the body for its bounding sphere, because three.js sorts by the center and a line that is drawn before its body disappears", async () => {
    const box = new BoxGeometry(1, 1, 1);
    const sphereWithoutEdges = new SphereGeometry(1, 96, 48).translate(0, 0, 8);
    const { view, edge } = await createView(ColorableMergedAnalyticEdge, {
      body: [box, sphereWithoutEdges],
      edge: [box, sphereWithoutEdges],
    });
    const sphere = edge.geometry.boundingSphere;
    expect(sphere?.center.z).not.toBe(0);
    expect(sphere?.center).toStrictEqual(view.body?.geometry.boundingSphere?.center);
    const position = box.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      expect(sphere?.containsPoint(new Vector3().fromBufferAttribute(position, i))).toBe(true);
    }
  });

  describe("draws only the chunks in the viewport", () => {
    const center = new Vector3(1000, 0, 0);
    const createLongRow = () =>
      createView(ColorableMergedAnalyticEdge, { edge: createRowOfBoxes(1000) });

    it("a camera close to a part of the edges draws fewer chunks, and a camera that shows all draws all again", async () => {
      const { edge } = await createLongRow();
      const total = geometryOf(edge).instanceCount;
      const drawnCloseUp = countDrawnChunks(edge, createCamera(new Vector3(1000, 0, 20), center));
      expect(drawnCloseUp).toBeGreaterThan(0);
      expect(drawnCloseUp).toBeLessThan(total / 10);
      expect(countDrawnChunks(edge, createCamera(new Vector3(1000, 0, 3000), center))).toBe(total);
    });

    it("follows the matrixWorld of the edge, so a moved view does not lose its lines", async () => {
      const { view, edge } = await createLongRow();
      const camera = createCamera(new Vector3(5000, 0, 20), new Vector3(5000, 0, 0));
      expect(countDrawnChunks(edge, camera)).toBe(0);
      view.position.x = 4000;
      view.updateMatrixWorld();
      expect(countDrawnChunks(edge, camera)).toBeGreaterThan(0);
    });

    it("draws all chunks when frustumCulled is false, as three.js does for an object", async () => {
      const { edge } = await createLongRow();
      const total = geometryOf(edge).instanceCount;
      const closeUp = createCamera(new Vector3(1000, 0, 20), center);
      expect(countDrawnChunks(edge, closeUp)).toBeLessThan(total);
      edge.frustumCulled = false;
      expect(countDrawnChunks(edge, closeUp)).toBe(total);
    });
  });

  it("dispose() of the geometry disposes its textures, so a rebuild does not leak GPU memory", async () => {
    const { edge } = await createView(ColorableMergedAnalyticEdge, { edge: createRowOfBoxes(1) });
    const { segmentTexture, chunkTexture } = geometryOf(edge);
    const disposed = new Set<unknown>();
    for (const texture of [segmentTexture, chunkTexture]) {
      texture.addEventListener("dispose", () => disposed.add(texture));
    }
    edge.geometry.dispose();
    expect(disposed).toStrictEqual(new Set([segmentTexture, chunkTexture]));
  });

  it("sources without edges merge to an edge that draws nothing, so a view of smooth geometries does not fail", async () => {
    const { edge } = await createView(ColorableMergedAnalyticEdge, {
      edge: [new SphereGeometry(1, 96, 48)],
    });
    expect(countDrawnChunks(edge, createCamera(new Vector3(0, 0, 10), new Vector3()))).toBe(0);
    expect(
      new Raycaster(new Vector3(0, 0, 10), new Vector3(0, 0, -1)).intersectObject(edge),
    ).toStrictEqual([]);
  });

  it("the constructor throws for an edgeWorkerPool without useFastEdgesGeometry, because the pool generates the edges of FastEdgesGeometry", () => {
    const edgeWorkerPool = Object.create(EdgeWorkerPool.prototype) as EdgeWorkerPool;
    expect(() => new ColorableMergedAnalyticEdge({ color: [1, 1, 1, 1], edgeWorkerPool })).toThrow(
      "useFastEdgesGeometry",
    );
  });
});
