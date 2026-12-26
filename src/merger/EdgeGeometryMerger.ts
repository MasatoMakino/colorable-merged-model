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
  type IColorableMergedEdge,
  readGeometryCount,
  type TweenableColorMap,
} from "../index.js";
import { detachFromParent } from "./detachFromParent.js";
import { GeometryMerger } from "./GeometryMerger.js";
import { MainThreadSlices } from "./MainThreadSlices.js";
import { readPoolPosition } from "./readPoolPosition.js";

interface EdgeSource {
  geometry: BufferGeometry;
  uniformIndex: number;
}

interface MainThreadSource {
  source: EdgeSource;
  resolve: (edges: BufferGeometry) => void;
  reject: (error: unknown) => void;
}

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
  const indexAttr = geometry.getIndex();
  const indexCount = indexAttr ? indexAttr.count : geometry.getAttribute("position").count;
  if (indexCount / 3 <= POOL_MIN_TRIANGLES) return null;
  const position = readPoolPosition(geometry);
  if (position === null) return null;
  const index = indexAttr?.array ?? null;
  if (index !== null && !(index instanceof Uint16Array || index instanceof Uint32Array)) {
    return null;
  }
  return { position, index };
}

/**
 * add() records the source geometry only. The edges are generated when the
 * merge runs.
 */
export class EdgeGeometryMerger extends GeometryMerger<ColorableMergedEdgeParam> {
  private readonly sources: EdgeSource[] = [];

  /**
   * @throws Error if `option.edgeWorkerPool` is set and `option.useFastEdgesGeometry` is not true.
   */
  constructor(object3D: IColorableMergedEdge, option: ColorableMergedEdgeParam) {
    if (option.edgeWorkerPool !== undefined && option.useFastEdgesGeometry !== true) {
      throw new Error(
        "ColorableMergedEdge: edgeWorkerPool generates the output of FastEdgesGeometry, so it needs useFastEdgesGeometry: true",
      );
    }
    option.edgeDetail = option.edgeDetail ?? 7;
    super(object3D, option);
  }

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
   * resolves with an edge geometry, object3D returns to the same parent at
   * its place among the siblings, unless the caller has added it to another
   * parent meanwhile. Without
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
    const reattach = detachFromParent(this.object3D);
    const hasGeometry = await this.mergeEdgesWhilePending(true);
    if (hasGeometry) reattach();
  }

  /**
   * The merger settles before the pending flag clears, so no add() or merge()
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
      const merged =
        deferred && edges.length > 0
          ? this.setMergedGeometry(await this.mergeGeometriesDeferred(edges))
          : this.applyMerge(edges);
      if (merged && deferred && this.computesSourceBounds()) {
        this.setMergedBounds(edges);
      }
      return merged;
    } catch (error) {
      this.object3D.parent?.remove(this.object3D);
      throw error;
    } finally {
      this.markMerged();
      this.sources.length = 0;
      this.mergePending = false;
    }
  }

  /** Merges the edges of a deferred merge. An override can yield to other tasks. */
  protected async mergeGeometriesDeferred(
    geometries: BufferGeometry[],
  ): Promise<BufferGeometry | null> {
    return this.mergeGeometries(geometries);
  }

  /** Whether the bounds of the merged geometry come from the bounds of its sources. */
  protected computesSourceBounds(): boolean {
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
    const slices = new MainThreadSlices();
    try {
      await slices.nextSlice();
      for (const [i, entry] of entries.entries()) {
        if (signal.aborted) return;
        try {
          const edges = await this.toMergeSource(entry.source.geometry, entry.source.uniformIndex);
          if (this.computesSourceBounds() && readGeometryCount(edges) > 0) {
            edges.computeBoundingBox();
            edges.computeBoundingSphere();
          }
          entry.resolve(edges);
        } catch (error) {
          for (const rest of entries.slice(i)) rest.reject(error);
          return;
        }
        if (slices.isSliceOver) await slices.nextSlice();
      }
    } finally {
      slices.close();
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
      computeBounds: this.computesSourceBounds(),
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
