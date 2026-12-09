import {
  Box3,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  Sphere,
  Vector3,
} from "three";
import type { EdgeWorkerPool } from "../EdgeWorkerPool.js";
import {
  type ColorableMergedEdgeParam,
  FastEdgesGeometry,
  readGeometryCount,
  type TweenableColorMap,
} from "../index.js";
import { GeometryMerger } from "./GeometryMerger.js";

interface EdgeSource {
  geometry: BufferGeometry;
  uniformIndex: number;
}

interface MainThreadSource {
  source: EdgeSource;
  resolve: (edges: BufferGeometry) => void;
  reject: (error: unknown) => void;
}

/** Leaves the rest of a 60 Hz frame to rendering. */
const MAIN_THREAD_SLICE_MS = 8;

interface PoolInput {
  position: Float32Array;
  index: Uint16Array | Uint32Array | null;
}

/**
 * Up to this size, the per-message cost of a worker exceeds the generation
 * on the main thread.
 */
const POOL_MIN_TRIANGLES = 256;

/**
 * Returns the arrays that the pool reads, or null when the geometry stays on
 * the main thread: a small geometry, or an attribute layout whose values
 * FastEdgesGeometry does not read from the plain array.
 */
function readPoolInput(geometry: BufferGeometry): PoolInput | null {
  const positionAttr = geometry.getAttribute("position");
  const indexAttr = geometry.getIndex();
  const indexCount = indexAttr ? indexAttr.count : positionAttr.count;
  if (indexCount / 3 <= POOL_MIN_TRIANGLES) return null;
  const isInterleaved =
    (positionAttr as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute ===
    true;
  if (isInterleaved || positionAttr.normalized) return null;
  if (!(positionAttr.array instanceof Float32Array)) return null;
  const index = indexAttr?.array ?? null;
  if (index !== null && !(index instanceof Uint16Array || index instanceof Uint32Array)) {
    return null;
  }
  return { position: positionAttr.array, index };
}

/**
 * add() records the source geometry only. The edges are generated when the
 * merge runs.
 */
export class EdgeGeometryMerger extends GeometryMerger<ColorableMergedEdgeParam> {
  private readonly sources: EdgeSource[] = [];

  /**
   * Rejects a geometry without a position attribute here, so that one bad
   * source does not fail the merge of all the others.
   */
  public override async add(geometry: BufferGeometry, colorMap: TweenableColorMap, index: number) {
    this.assertMutable();
    if (geometry.getAttribute("position") == null) {
      throw new Error("EdgeGeometryMerger: the geometry has no position attribute");
    }
    this.sources.push({ geometry, uniformIndex: colorMap.getUniformIndex(index) });
  }

  /**
   * A second call before the promise settles rejects: both calls would read
   * the same sources and merge the edges twice. When the generation fails,
   * object3D leaves its parent, as with {@link mergeDeferred}, and the merger
   * settles: add() and merge() reject afterwards.
   */
  override async merge(): Promise<void> {
    this.assertMutable();
    await this.mergeEdgesWhilePending(false);
  }

  /**
   * Generate and merge the edges after the current task ends.
   *
   * object3D leaves its parent until the edge geometry is set: an empty
   * LineSegments makes raycasting throw, and WebGLNodesHandler keeps the
   * shader that it built for a geometry without attributes. When the promise
   * resolves with an edge geometry, object3D returns to the same parent,
   * unless the caller has added it to another parent meanwhile. Without
   * sources, object3D stays detached, as with {@link merge}. When the
   * generation fails, the promise rejects, object3D stays detached, and the
   * merger settles.
   *
   * With `option.edgeWorkerPool`, the pool generates the edges of each source
   * above 256 triangles whose position is a Float32Array that is not
   * interleaved or normalized, and whose index is a Uint16Array, a
   * Uint32Array, or absent. The main thread generates the others. The merged
   * geometry keeps the add() order. A rejection of the pool rejects the promise.
   * When the promise rejects, the tasks of this merge that wait for a worker
   * leave the pool, so they do not delay the other users of the pool.
   * With or without a pool, the main thread yields about every 8 ms while it
   * generates, so that frames can render.
   */
  async mergeDeferred(): Promise<void> {
    this.assertMutable();
    const parent = this.object3D.parent;
    parent?.remove(this.object3D);
    const hasGeometry = await this.mergeEdgesWhilePending(true);
    if (hasGeometry && this.object3D.parent === null) {
      parent?.add(this.object3D);
    }
  }

  /**
   * applyMerge() runs before the pending flag clears, so no add() or merge()
   * slips in between the generation and the settled state.
   */
  private async mergeEdgesWhilePending(deferred: boolean): Promise<boolean> {
    this.mergePending = true;
    try {
      if (deferred) {
        // The edges never appear within the calling task, as with a generation in a worker.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const edges = deferred
        ? await this.generateDeferred()
        : await Promise.all(
            this.sources.map((source) => this.toMergeSource(source.geometry, source.uniformIndex)),
          );
      const merged = this.applyMerge(edges);
      if (merged && deferred && this.computesBounds()) {
        this.setMergedBounds(edges);
      }
      return merged;
    } catch (error) {
      this.object3D.parent?.remove(this.object3D);
      this.markMerged();
      throw error;
    } finally {
      this.sources.length = 0;
      this.mergePending = false;
    }
  }

  private computesBounds(): boolean {
    return this.option.edgeWorkerPool !== undefined && this.option.computeBoundsInWorker !== false;
  }

  /**
   * Each source carries its own bounds, or none when it has no edges. The
   * sphere center is the center of the merged box, as in
   * computeBoundingSphere(): three.js sorts transparent objects by it, so
   * another center changes the draw order of the body and the edge.
   */
  private setMergedBounds(edges: BufferGeometry[]): void {
    const box = new Box3();
    for (const source of edges) {
      if (source.boundingBox) box.union(source.boundingBox);
    }
    if (box.isEmpty()) return;
    const center = box.getCenter(new Vector3());
    let radius = 0;
    for (const source of edges) {
      if (source.boundingSphere) {
        const { center: sourceCenter, radius: sourceRadius } = source.boundingSphere;
        radius = Math.max(radius, center.distanceTo(sourceCenter) + sourceRadius);
      }
    }
    this.object3D.geometry.boundingBox = box;
    this.object3D.geometry.boundingSphere = new Sphere(center, radius);
  }

  /**
   * Submits the large sources to the pool first. The main thread converts the
   * others in later tasks, after the pool has posted its tasks to the workers,
   * and yields between slices so that frames can render.
   */
  private generateDeferred(): Promise<BufferGeometry[]> {
    const pool = this.option.edgeWorkerPool;
    // Reads every source before the first task enters the pool, so a source that throws leaves no task behind.
    const inputs = this.sources.map((source) => (pool ? readPoolInput(source.geometry) : null));
    const abort = new AbortController();
    const mainThreadSources: MainThreadSource[] = [];
    const all = Promise.all(
      this.sources.map((source, i) => {
        const input = inputs[i];
        if (pool !== undefined && input !== null) {
          return this.generateInPool(pool, input, source.uniformIndex, abort.signal);
        }
        return new Promise<BufferGeometry>((resolve, reject) => {
          mainThreadSources.push({ source, resolve, reject });
        });
      }),
    );
    // After a rejection, the waiting tasks of this merge leave the shared pool and the conversion stops.
    // The caller still receives the rejection through `all`.
    all.catch(() => abort.abort());
    void this.convertInSlices(mainThreadSources, abort.signal);
    return all;
  }

  private async convertInSlices(entries: MainThreadSource[], signal: AbortSignal): Promise<void> {
    const channel = new MessageChannel();
    // A message task, unlike a nested setTimeout, is not clamped to 4 ms.
    const nextTask = () =>
      new Promise<void>((resolve) => {
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage(null);
      });
    try {
      await nextTask();
      let sliceStart = performance.now();
      for (const [i, entry] of entries.entries()) {
        if (signal.aborted) return;
        try {
          const edges = await this.toMergeSource(entry.source.geometry, entry.source.uniformIndex);
          if (this.computesBounds() && readGeometryCount(edges) > 0) {
            edges.computeBoundingBox();
            edges.computeBoundingSphere();
          }
          entry.resolve(edges);
        } catch (error) {
          for (const rest of entries.slice(i)) rest.reject(error);
          return;
        }
        if (performance.now() - sliceStart >= MAIN_THREAD_SLICE_MS) {
          await nextTask();
          sliceStart = performance.now();
        }
      }
    } finally {
      channel.port1.close();
    }
  }

  private async generateInPool(
    pool: EdgeWorkerPool,
    input: PoolInput,
    uniformIndex: number,
    signal: AbortSignal,
  ): Promise<BufferGeometry> {
    const result = await pool.generate(input.position, input.index, {
      thresholdAngle: this.option.edgeDetail,
      computeBounds: this.computesBounds(),
      signal,
    });
    const edges = new BufferGeometry();
    edges.setAttribute("position", new Float32BufferAttribute(result.position, 3));
    edges.boundingBox = result.boundingBox;
    edges.boundingSphere = result.boundingSphere;
    return this.withModelIndex(edges, uniformIndex);
  }

  protected override async convert(geometry: BufferGeometry) {
    if (this.option.useFastEdgesGeometry) {
      return new FastEdgesGeometry(geometry, this.option.edgeDetail);
    }
    return new EdgesGeometry(geometry, this.option.edgeDetail);
  }
}
