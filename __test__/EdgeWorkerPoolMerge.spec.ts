import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  IntType,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { EdgeWorkerPool } from "../src";
import { installFakeEdgeWorker } from "./FakeEdgeWorker.js";

type AnyAttribute = BufferAttribute | InterleavedBufferAttribute;

const describeAttribute = (attribute: AnyAttribute) => ({
  array: attribute.array,
  itemSize: attribute.itemSize,
  normalized: attribute.normalized,
  gpuType: (attribute as { gpuType?: number }).gpuType,
});

/** The parts of a geometry that a renderer reads. */
const describeGeometry = (geometry: BufferGeometry) => ({
  index: geometry.index === null ? null : describeAttribute(geometry.index),
  attributes: Object.entries(geometry.attributes).map(([name, attribute]) => [
    name,
    describeAttribute(attribute),
  ]),
  morphAttributes: Object.entries(geometry.morphAttributes).map(([name, targets]) => [
    name,
    targets.map(describeAttribute),
  ]),
  morphTargetsRelative: geometry.morphTargetsRelative,
});

/** A geometry of `vertexCount` vertices whose index refers to the given vertices. */
const indexedPoints = (vertexCount: number, index: number[]): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertexCount * 3), 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1));
  return geometry;
};

/** A position and an index each larger than one task of the merge, which splits them inside the geometry. */
const largeIndexed = (): BufferGeometry => {
  const vertexCount = 1_500_000;
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(
      Float32Array.from({ length: vertexCount * 3 }, (_, i) => i),
      3,
    ),
  );
  geometry.setIndex(
    new BufferAttribute(
      Uint32Array.from({ length: 2_500_000 }, (_, i) => (i * 7) % vertexCount),
      1,
    ),
  );
  return geometry;
};

const interleaved = (offset: number): BufferGeometry => {
  const source = new BoxGeometry(1, 1, 1).translate(offset, 0, 0);
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const data = new Float32Array(position.count * 6);
  for (let i = 0; i < position.count; i++) {
    data.set([position.getX(i), position.getY(i), position.getZ(i)], i * 6);
    data.set([normal.getX(i), normal.getY(i), normal.getZ(i)], i * 6 + 3);
  }
  const buffer = new InterleavedBuffer(data, 6);
  const geometry = new BufferGeometry();
  geometry.setIndex(source.getIndex());
  geometry.setAttribute("position", new InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute("normal", new InterleavedBufferAttribute(buffer, 3, 3));
  // -128 of a normalized Int8Array changes in the component copy of three.js.
  const colors = new Int8Array(position.count * 4).fill(-128);
  const colorBuffer = new InterleavedBuffer(colors, 4);
  geometry.setAttribute("color", new InterleavedBufferAttribute(colorBuffer, 3, 0, true));
  return geometry;
};

/**
 * Int16 positions with one element of padding, as GLTFLoader reads a quantized glTF file.
 */
const paddedInterleaved = (): BufferGeometry => {
  const vertexCount = 100_000;
  const data = Int16Array.from({ length: vertexCount * 4 }, (_, i) => i);
  const position = new InterleavedBufferAttribute(new InterleavedBuffer(data, 4), 3, 0);
  return new BufferGeometry().setAttribute("position", position);
};

const morphed = (offset: number): BufferGeometry => {
  const geometry = new BoxGeometry(1, 1, 1).translate(offset, 0, 0);
  const position = geometry.getAttribute("position");
  geometry.morphAttributes.position = [position.clone(), position.clone()];
  geometry.morphAttributes.normal = [geometry.getAttribute("normal").clone()];
  geometry.morphTargetsRelative = true;
  return geometry;
};

const quantized = (offset: number): BufferGeometry => {
  const geometry = new BoxGeometry(1, 1, 1).translate(offset, 0, 0);
  const position = geometry.getAttribute("position");
  const data = Int16Array.from(position.array, (value) => Math.round(value * 10000));
  geometry.setAttribute("position", new BufferAttribute(data, 3, true));
  return geometry;
};

const withGpuType = (offset: number): BufferGeometry => {
  const geometry = new BoxGeometry(1, 1, 1).translate(offset, 0, 0);
  const ids = new BufferAttribute(new Int32Array(geometry.getAttribute("position").count), 1);
  ids.gpuType = IntType;
  geometry.setAttribute("id", ids);
  return geometry;
};

const withUint16Index = (): BufferGeometry => {
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.setIndex(new BufferAttribute(new Uint16Array(geometry.getIndex()?.array ?? []), 1));
  return geometry;
};

const normalizedIndex = (): BufferGeometry => {
  const geometry = new BoxGeometry(1, 1, 1);
  const index = geometry.getIndex()?.array ?? [];
  geometry.setIndex(
    new BufferAttribute(
      Uint16Array.from(index, (value) => value * 3000),
      1,
      true,
    ),
  );
  return geometry;
};

describe("EdgeWorkerPool.mergeGeometries", () => {
  /**
   * Delivers each message in a task of its own, as a browser does. A port of Node handles the
   * messages that arrive meanwhile in the same task, so no other task runs between them.
   */
  class TaskMessageChannel {
    readonly port1 = { onmessage: null as (() => void) | null, close: () => {} };
    readonly port2 = { postMessage: () => void setTimeout(() => this.port1.onmessage?.(), 0) };
  }

  beforeEach(() => {
    installFakeEdgeWorker();
    vi.stubGlobal("MessageChannel", TaskMessageChannel);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const createPool = () =>
    new EdgeWorkerPool({ workerUrl: "/lib/edgeWorker.js", wasmUrl: "/lib/edges.wasm" });

  test.each<[string, () => BufferGeometry[]]>([
    [
      "indexed geometries",
      () => [new SphereGeometry(1, 48, 24), new TorusKnotGeometry(1, 0.3, 64, 12)],
    ],
    [
      "geometries without an index",
      () => [
        new SphereGeometry(1, 48, 24).toNonIndexed(),
        new TorusKnotGeometry(1, 0.3, 64, 12).toNonIndexed(),
      ],
    ],
    [
      "a merged index just below 65535",
      () => [indexedPoints(60000, [0, 1, 2]), indexedPoints(6000, [0, 1, 5534])],
    ],
    [
      "a merged index of 65535",
      () => [indexedPoints(60000, [0, 1, 2]), indexedPoints(6000, [0, 1, 5535])],
    ],
    ["a Uint16 and a Uint32 index", () => [withUint16Index(), new BoxGeometry(2, 2, 2)]],
    ["interleaved attributes", () => [interleaved(0), interleaved(2)]],
    ["morph attributes", () => [morphed(0), morphed(2)]],
    ["a normalized Int16Array position", () => [quantized(0), quantized(2)]],
    ["an attribute with a gpuType", () => [withGpuType(0), withGpuType(2)]],
    [
      "a geometry larger than one task of the merge",
      () => [largeIndexed(), indexedPoints(10, [0, 1, 9])],
    ],
    [
      "a normalized index, which three.js reads through getX()",
      () => [normalizedIndex(), normalizedIndex()],
    ],
  ])(
    "the geometry of %s equals that of mergeGeometries() of three.js, because mergeWithDeferredEdges() must render as merge()",
    async (_, create) => {
      const pool = createPool();
      const merged = await pool.mergeGeometries(create());
      const expected = mergeGeometries(create()) as BufferGeometry;

      expect(merged).not.toBeNull();
      expect(describeGeometry(merged as BufferGeometry)).toEqual(describeGeometry(expected));
      pool.terminate();
    },
    // The comparison of the large geometry takes seconds in jsdom.
    20_000,
  );

  test("interleaved positions with padding, larger than one piece of the merge, equal those of three.js, because a quantized glTF file must render as with merge()", async () => {
    const pool = createPool();
    const create = () => [paddedInterleaved(), paddedInterleaved()];
    const positionOf = (geometry: BufferGeometry | null) =>
      geometry?.getAttribute("position").array ?? [];
    const merged = positionOf(await pool.mergeGeometries(create()));
    const expected = positionOf(mergeGeometries(create()));

    expect(merged.length).toBe(expected.length);
    // toEqual() takes minutes to print the difference of arrays of this size.
    expect(Array.from(merged).findIndex((value, i) => value !== expected[i])).toBe(-1);
    pool.terminate();
  });

  const box = () => new BoxGeometry(1, 1, 1);
  test.each<[string, () => BufferGeometry[]]>([
    ["an index in one geometry only", () => [box(), box().toNonIndexed()]],
    [
      "a missing attribute",
      () => {
        const geometry = box();
        geometry.deleteAttribute("normal");
        return [box(), geometry];
      },
    ],
    ["different morph targets", () => [morphed(0), box()]],
    [
      "a different morphTargetsRelative",
      () => {
        const geometry = morphed(0);
        geometry.morphTargetsRelative = false;
        return [morphed(0), geometry];
      },
    ],
    ["a different array type", () => [box(), quantized(0)]],
    [
      "a different itemSize",
      () => {
        const geometry = box();
        const uv = geometry.getAttribute("uv");
        geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv.count * 3), 3));
        return [box(), geometry];
      },
    ],
    [
      "a different normalized flag",
      () => {
        const geometry = box();
        const uv = geometry.getAttribute("uv");
        geometry.setAttribute("uv", new BufferAttribute(uv.array, 2, true));
        return [box(), geometry];
      },
    ],
    [
      "a different gpuType",
      () => [
        withGpuType(0),
        (() => {
          const geometry = withGpuType(0);
          (geometry.getAttribute("id") as BufferAttribute).gpuType = 1015;
          return geometry;
        })(),
      ],
    ],
  ])(
    "geometries with %s resolve with null where mergeGeometries() of three.js returns null, so the body merge rejects as with merge()",
    async (_, create) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const pool = createPool();

      expect(mergeGeometries(create())).toBeNull();
      const logged = vi.mocked(console.error).mock.calls.length;
      await expect(pool.mergeGeometries(create())).resolves.toBeNull();
      // The reason in the console is the only clue to which geometry and attribute differ.
      expect(String(vi.mocked(console.error).mock.calls[logged]?.[0])).toContain(
        "EdgeWorkerPool: mergeGeometries() failed",
      );
      pool.terminate();
    },
  );

  /** Counts the tasks that run until it stops, so a test can see whether the merge yields. */
  const countTasks = () => {
    const counter = { tasks: 0, running: true };
    const tick = () => {
      if (!counter.running) return;
      counter.tasks++;
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    return counter;
  };

  const triangle = new BufferGeometry().setAttribute(
    "position",
    new BufferAttribute(new Float32Array(9), 3),
  );
  // Discard condition: technical. Each input takes longer to merge than a few slices of
  // MainThreadSlices. Enlarge the inputs if the slices or the machines make the count too low.
  test.each<[string, () => BufferGeometry[]]>([
    ["a geometry of millions of elements merges", () => [largeIndexed()]],
    [
      "hundreds of thousands of tiny geometries merge",
      () => Array.from({ length: 300_000 }, () => triangle),
    ],
  ])("%s over several tasks, so the merge does not block rendering or input", async (_, create) => {
    const pool = createPool();
    const geometries = create();
    const counter = countTasks();
    await pool.mergeGeometries(geometries);
    counter.running = false;

    expect(counter.tasks).toBeGreaterThanOrEqual(3);
    pool.terminate();
  });

  test.each<[string, (pool: EdgeWorkerPool, controller: AbortController) => void, string]>([
    ["an abort", (_, controller) => controller.abort(new Error("cancelled")), "cancelled"],
    ["a terminated pool", (pool) => pool.terminate(), "terminated"],
  ])(
    "%s during the merge rejects at the next task, so a cancelled view does not keep the main thread busy",
    async (_, stop, message) => {
      const pool = createPool();
      const controller = new AbortController();
      const merged = pool.mergeGeometries([largeIndexed()], { signal: controller.signal });
      await new Promise((resolve) => setTimeout(resolve, 0));
      stop(pool, controller);
      const counter = countTasks();

      await expect(merged).rejects.toThrow(message);
      counter.running = false;
      expect(counter.tasks).toBeLessThanOrEqual(1);
      pool.terminate();
    },
  );

  test.each<[string, () => BufferGeometry[]]>([
    [
      "two geometries",
      () => [new SphereGeometry(1, 48, 24), new TorusKnotGeometry(1, 0.3, 64, 12)],
    ],
    ["one geometry", () => [new SphereGeometry(1, 48, 24)]],
  ])(
    "the sources of %s keep their arrays, so a geometry that the edge merger shares still generates edges",
    async (_, create) => {
      const pool = createPool();
      const geometries = create();
      const before = geometries.map((geometry) => describeGeometry(geometry.clone()));
      await pool.mergeGeometries(geometries, { computeBounds: true });

      expect(geometries.map(describeGeometry)).toEqual(before);
      pool.terminate();
    },
  );

  const positionLast = (offset: number): BufferGeometry => {
    const source = new BoxGeometry(1, 1, 1).translate(offset, 0, 0);
    const geometry = new BufferGeometry();
    geometry.setIndex(source.getIndex());
    geometry.setAttribute("normal", source.getAttribute("normal"));
    geometry.setAttribute("position", source.getAttribute("position"));
    return geometry;
  };
  test.each<[string, () => BufferGeometry[]]>([
    [
      "indexed geometries",
      () => [
        new SphereGeometry(1, 48, 24),
        new TorusKnotGeometry(1, 0.3, 64, 12).translate(3, 0, 0),
      ],
    ],
    ["a position after another attribute", () => [positionLast(0), positionLast(3)]],
  ])(
    "with computeBounds, the geometry of %s equals that of three.js and has its bounds, because three.js draws transparent objects in the order of the sphere center",
    async (_, create) => {
      const pool = createPool();
      const merged = (await pool.mergeGeometries(create(), {
        computeBounds: true,
      })) as BufferGeometry;
      const expected = mergeGeometries(create()) as BufferGeometry;
      expected.computeBoundingBox();
      expected.computeBoundingSphere();

      expect(describeGeometry(merged)).toEqual(describeGeometry(expected));
      expect(merged.boundingBox).toEqual(expected.boundingBox);
      expect(merged.boundingSphere).toEqual(expected.boundingSphere);
      pool.terminate();
    },
  );
});
