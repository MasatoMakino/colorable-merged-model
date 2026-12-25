/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EdgeWorkerPool, FastEdgesGeometry } from "../src";
import { FakeEdgeWorker, installFakeEdgeWorker, SLOW_FETCH_MS } from "./FakeEdgeWorker.js";

const arraysOf = (geometry: BufferGeometry) =>
  [
    geometry.getAttribute("position").array as Float32Array,
    (geometry.getIndex()?.array ?? null) as Uint16Array | Uint32Array | null,
  ] as const;

const fastEdges = (geometry: BufferGeometry, thresholdAngle: number) =>
  new FastEdgesGeometry(geometry, thresholdAngle).getAttribute("position").array as Float32Array;

describe("EdgeWorkerPool", () => {
  let fetched: string[];
  beforeEach(() => {
    fetched = installFakeEdgeWorker();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const createPool = (workerUrl = "/lib/edgeWorker.js", maxWorkers = 2) =>
    new EdgeWorkerPool({ workerUrl, wasmUrl: "/lib/edges.wasm", maxWorkers });

  it("every task of a batch larger than the pool resolves with the output of FastEdgesGeometry, so the pool can replace the main-thread generation", async () => {
    const pool = createPool();
    const geometries = [
      new SphereGeometry(1, 64, 64),
      new BoxGeometry(1, 1, 1, 4, 4, 4),
      new TorusKnotGeometry(1, 0.3, 64, 16),
      new SphereGeometry(2, 32, 16),
      new BoxGeometry(2, 1, 1, 8, 2, 2),
    ];

    const results = await Promise.all(
      geometries.map((geometry) => pool.generate(...arraysOf(geometry), { thresholdAngle: 7 })),
    );
    results.forEach((result, i) => {
      expect(result.position).toStrictEqual(fastEdges(geometries[i], 7));
    });
    pool.terminate();
  });

  it("with computeBounds, the bounds equal those that three.js computes for the same edges, so the first render can skip computing them", async () => {
    const pool = createPool();
    const geometry = new TorusKnotGeometry(1, 0.3, 64, 16).translate(5, -2, 1);
    const result = await pool.generate(...arraysOf(geometry), {
      thresholdAngle: 7,
      computeBounds: true,
    });
    const expected = new BufferGeometry();
    expected.setAttribute("position", new Float32BufferAttribute(fastEdges(geometry, 7), 3));
    expected.computeBoundingBox();
    expected.computeBoundingSphere();
    expect(result.boundingBox).toEqual(expected.boundingBox);
    expect(result.boundingSphere).toEqual(expected.boundingSphere);
    pool.terminate();
  });

  it("without computeBounds, the result has no bounds, so three.js computes them when it needs them", async () => {
    const pool = createPool();
    const result = await pool.generate(...arraysOf(new TorusKnotGeometry(1, 0.3, 64, 16)), {
      thresholdAngle: 7,
    });
    expect(result.boundingBox).toBeNull();
    expect(result.boundingSphere).toBeNull();
    pool.terminate();
  });

  it("computeBounds() resolves with the bounds that three.js computes for the position array, so a body can skip computing them", async () => {
    const pool = createPool();
    const geometry = new TorusKnotGeometry(1, 0.3, 64, 16).translate(5, -2, 1);
    const result = await pool.computeBounds(arraysOf(geometry)[0]);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    expect(result?.boundingBox).toEqual(geometry.boundingBox);
    expect(result?.boundingSphere).toEqual(geometry.boundingSphere);
    pool.terminate();
  });

  it.each([0, 2])(
    "computeBounds() of %i elements, less than one vertex, resolves with null, so one bad array does not stop the pool for its other users",
    async (length) => {
      const pool = createPool();
      await expect(pool.computeBounds(new Float32Array(length))).resolves.toBeNull();
      await expect(pool.computeBounds(new Float32Array(3))).resolves.not.toBeNull();
      pool.terminate();
    },
  );

  it("a batch runs its bounds tasks before its edge tasks, because a body stays out of the view until its bounds arrive", async () => {
    const pool = createPool("/lib/edgeWorker.js", 1);
    const geometry = new TorusKnotGeometry(1, 0.3, 64, 16);
    const settled: string[] = [];
    await Promise.all([
      pool.generate(...arraysOf(geometry)).then(() => settled.push("edges")),
      pool.computeBounds(arraysOf(geometry)[0]).then(() => settled.push("bounds")),
    ]);
    expect(settled).toEqual(["bounds", "edges"]);
    pool.terminate();
  });

  it("a bounds task does not wait for the WASM module, because a body stays out of the view until its bounds arrive", async () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const pool = createPool();
    const result = await pool.computeBounds(arraysOf(new BoxGeometry(1, 1, 1))[0]);
    expect(result?.boundingSphere).not.toBeNull();
    pool.terminate();
  });

  it("a bounds task runs before the edge tasks that already wait, so a body does not wait for the edges of other views", async () => {
    const pool = createPool("/lib/edgeWorker.js", 1);
    const geometry = new TorusKnotGeometry(1, 0.3, 64, 16);
    const settled: string[] = [];
    const edges = [1, 2, 3].map((i) =>
      pool.generate(...arraysOf(geometry)).then(() => settled.push(`edges${i}`)),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const bounds = pool.computeBounds(arraysOf(geometry)[0]).then(() => settled.push("bounds"));
    await Promise.all([...edges, bounds]);
    expect(settled.indexOf("bounds")).toBe(1);
    pool.terminate();
  });

  it("the pool runs no more workers than maxWorkers, because each worker keeps its WASM memory", async () => {
    const pool = createPool("/lib/edgeWorker.js", 2);
    const geometry = new BoxGeometry(1, 1, 1, 4, 4, 4);
    await Promise.all(Array.from({ length: 5 }, () => pool.generate(...arraysOf(geometry))));
    expect(FakeEdgeWorker.instances.length).toBe(2);
    pool.terminate();
  });

  it("generate() leaves the arrays of the caller usable, because the caller owns the source geometry until the merge settles", async () => {
    const pool = createPool();
    const [position, index] = arraysOf(new BoxGeometry(1, 1, 1, 4, 4, 4));
    const positionLength = position.length;
    await pool.generate(position, index);
    expect(position.length).toBe(positionLength);
    expect(index?.length).toBeGreaterThan(0);
    pool.terminate();
  });

  it("a relative wasmUrl resolves against the document, not against the worker script", async () => {
    const pool = new EdgeWorkerPool({
      workerUrl: "workers/edgeWorker.js",
      wasmUrl: "lib/edges.wasm",
    });
    await pool.generate(...arraysOf(new BoxGeometry()));
    expect(fetched).toStrictEqual([new URL("lib/edges.wasm", location.href).href]);
    pool.terminate();
  });

  it.each([
    ["a WASM module", { workerUrl: "/lib/edgeWorker.js", wasmUrl: "/lib/missing.wasm" }],
    ["a worker script", { workerUrl: "/lib/missing.js", wasmUrl: "/lib/edges.wasm" }],
    [
      "a worker that cannot start",
      { workerUrl: "/lib/cross-origin.js", wasmUrl: "/lib/edges.wasm" },
    ],
  ])(
    "%s that fails to load rejects every pending task and every later task, so a merge never waits for the pool",
    async (_, urls) => {
      const pool = new EdgeWorkerPool({ ...urls, maxWorkers: 1 });
      const geometry = new BoxGeometry();
      const pending = [pool.generate(...arraysOf(geometry)), pool.generate(...arraysOf(geometry))];

      for (const task of pending) await expect(task).rejects.toThrow("EdgeWorkerPool");
      await expect(pool.generate(...arraysOf(geometry))).rejects.toThrow("EdgeWorkerPool");
      expect(FakeEdgeWorker.instances.every((worker) => worker.terminated)).toBe(true);
    },
  );

  it("a task that fails rejects only itself, so the other edges that share the pool go on", async () => {
    const pool = createPool("/lib/edgeWorker.js", 1);
    const [position] = arraysOf(new BoxGeometry());
    // An index far beyond the position array makes the WASM module trap.
    const broken = pool.generate(position, new Uint32Array([0, 1, 0x0fffffff]));

    await expect(broken).rejects.toThrow("EdgeWorkerPool");
    const next = await pool.generate(...arraysOf(new BoxGeometry()));
    expect(next.position.length).toBeGreaterThan(0);
    pool.terminate();
  });

  it("an abort removes a task that waits for a worker from the pool, so a failed merge does not hold the workers that other merges share", async () => {
    const pool = createPool("/lib/edgeWorker.js", 1);
    const abort = new AbortController();
    const running = pool.generate(...arraysOf(new BoxGeometry(1, 1, 1, 4, 4, 4)));
    const waiting = pool.generate(...arraysOf(new BoxGeometry()), { signal: abort.signal });
    // The dispatch microtask has posted the first task, so the second one waits for the worker.
    await Promise.resolve();

    abort.abort(new Error("the merge failed"));
    await expect(waiting).rejects.toThrow("the merge failed");
    await running;
    await pool.generate(...arraysOf(new BoxGeometry()));
    expect(FakeEdgeWorker.instances[0].tasksReceived).toBe(2);
    pool.terminate();
  });

  it("an abort rejects a running task at once, also when its worker never answers, so a caller without taskTimeoutMs can stop waiting", async () => {
    FakeEdgeWorker.stallFirstWorker = true;
    const pool = createPool("/lib/edgeWorker.js", 1);
    const abort = new AbortController();
    const aborted = pool.generate(...arraysOf(new BoxGeometry()), { signal: abort.signal });
    await Promise.resolve();

    abort.abort(new Error("stop"));
    await expect(aborted).rejects.toThrow("stop");
    pool.terminate();
  });

  it("an abort of a running task leaves its worker in the pool, so the next task needs no restart, because a restart loads the WASM module again", async () => {
    const pool = createPool("/lib/edgeWorker.js", 1);
    const abort = new AbortController();
    const aborted = pool.generate(...arraysOf(new SphereGeometry(1, 64, 64)), {
      signal: abort.signal,
    });
    await Promise.resolve();

    abort.abort(new Error("the merge failed"));
    await expect(aborted).rejects.toThrow("the merge failed");
    const next = await pool.generate(...arraysOf(new BoxGeometry()));
    expect(next.position.length).toBeGreaterThan(0);
    expect(FakeEdgeWorker.instances).toHaveLength(1);
    pool.terminate();
  });

  const createTimeoutPool = () =>
    new EdgeWorkerPool({
      workerUrl: "/lib/edgeWorker.js",
      wasmUrl: "/lib/edges.wasm",
      maxWorkers: 1,
      taskTimeoutMs: 50,
    });

  it("with taskTimeoutMs, a task that runs longer rejects, and the pool stops its worker and starts another for the tasks that wait", async () => {
    FakeEdgeWorker.stallFirstWorker = true;
    const pool = createTimeoutPool();
    const stalled = pool.generate(...arraysOf(new SphereGeometry(1, 64, 64)));
    const waiting = pool.generate(...arraysOf(new BoxGeometry()));

    await expect(stalled).rejects.toThrow("longer than 50 ms");
    expect((await waiting).position.length).toBeGreaterThan(0);
    expect(FakeEdgeWorker.instances.map((worker) => worker.terminated)).toStrictEqual([
      true,
      false,
    ]);
    pool.terminate();
  });

  it("with taskTimeoutMs, a task on a worker that has served tasks also times out, so a stuck call on a reused worker does not hold the pool", async () => {
    const pool = createTimeoutPool();
    await pool.generate(...arraysOf(new BoxGeometry()));
    FakeEdgeWorker.instances[0].stalls = true;

    await expect(pool.generate(...arraysOf(new BoxGeometry()))).rejects.toThrow(
      "longer than 50 ms",
    );
    expect((await pool.generate(...arraysOf(new BoxGeometry()))).position.length).toBeGreaterThan(
      0,
    );
    expect(FakeEdgeWorker.instances[0].terminated).toBe(true);
    pool.terminate();
  });

  it("with taskTimeoutMs, the time limit applies to each task alone, so a worker that ends a task in time keeps serving", async () => {
    const pool = createTimeoutPool();
    await pool.generate(...arraysOf(new BoxGeometry()));
    await new Promise((resolve) => setTimeout(resolve, 80));

    await pool.generate(...arraysOf(new BoxGeometry()));
    expect(FakeEdgeWorker.instances.map((worker) => worker.terminated)).toStrictEqual([false]);
    pool.terminate();
  });

  it("the timeout counts from when the WASM module is ready, so a slow download does not reject the first tasks", async () => {
    const pool = new EdgeWorkerPool({
      workerUrl: "/lib/edgeWorker.js",
      wasmUrl: "/slow/edges.wasm",
      maxWorkers: 1,
      taskTimeoutMs: SLOW_FETCH_MS / 2,
    });
    const result = await pool.generate(...arraysOf(new BoxGeometry()));
    expect(result.position.length).toBeGreaterThan(0);
    pool.terminate();
  });

  it("terminate() stops the workers and rejects the pending tasks and every later task", async () => {
    const pool = createPool();
    const geometry = new BoxGeometry();
    await pool.generate(...arraysOf(geometry));
    const pending = pool.generate(...arraysOf(geometry));

    pool.terminate();
    await expect(pending).rejects.toThrow("terminated");
    await expect(pool.generate(...arraysOf(geometry))).rejects.toThrow("terminated");
    expect(FakeEdgeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });

  it.each([0, 1.5, -1])("maxWorkers %s throws a RangeError", (maxWorkers) => {
    expect(() => createPool("/lib/edgeWorker.js", maxWorkers)).toThrow(RangeError);
  });

  // setTimeout fires at once for a delay above 2 ** 31 - 1.
  it.each([0, -1, Number.NaN, 2 ** 31])("taskTimeoutMs %s throws a RangeError", (taskTimeoutMs) => {
    expect(
      () =>
        new EdgeWorkerPool({
          workerUrl: "/lib/edgeWorker.js",
          wasmUrl: "/lib/edges.wasm",
          taskTimeoutMs,
        }),
    ).toThrow(RangeError);
  });

  it("the worker files import only files of their own directory, because an application copies the directory and loads it without a bundler", () => {
    const directory = "src/edgeWorker";
    for (const file of readdirSync(directory)) {
      const source = readFileSync(`${directory}/${file}`, "utf8");
      for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
        expect(specifier, file).toMatch(/^\.\/[^/]+\.js$/);
      }
    }
  });
});
