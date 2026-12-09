import { BufferGeometry, EdgesGeometry, Float32BufferAttribute } from "three";
import type { EdgeWorkerPool } from "../EdgeWorkerPool.js";
import {
  type ColorableMergedEdgeParam,
  FastEdgesGeometry,
  type TweenableColorMap,
} from "../index.js";
import { GeometryMerger } from "./GeometryMerger.js";

interface EdgeSource {
  geometry: BufferGeometry;
  uniformIndex: number;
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
   * above 256 triangles, and the main thread generates the others. The merged
   * geometry keeps the add() order. A rejection of the pool rejects the promise.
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
      const edges = await Promise.all(
        deferred
          ? this.toDeferredMergeSources()
          : this.sources.map((source) => this.toMergeSource(source.geometry, source.uniformIndex)),
      );
      return this.applyMerge(edges);
    } catch (error) {
      this.object3D.parent?.remove(this.object3D);
      this.markMerged();
      throw error;
    } finally {
      this.sources.length = 0;
      this.mergePending = false;
    }
  }

  /**
   * Submits the large sources to the pool first. The main thread converts the
   * others in a later task, after the pool has posted its tasks to the workers.
   */
  private toDeferredMergeSources(): Promise<BufferGeometry>[] {
    const pool = this.option.edgeWorkerPool;
    const afterDispatch = new Promise((resolve) => setTimeout(resolve, 0));
    return this.sources.map((source) => {
      const input = pool ? readPoolInput(source.geometry) : null;
      if (pool !== undefined && input !== null) {
        return this.generateInPool(pool, input, source.uniformIndex);
      }
      return afterDispatch.then(() => this.toMergeSource(source.geometry, source.uniformIndex));
    });
  }

  private async generateInPool(
    pool: EdgeWorkerPool,
    input: PoolInput,
    uniformIndex: number,
  ): Promise<BufferGeometry> {
    const position = await pool.generate(input.position, input.index, this.option.edgeDetail);
    const edges = new BufferGeometry();
    edges.setAttribute("position", new Float32BufferAttribute(position, 3));
    return this.withModelIndex(edges, uniformIndex);
  }

  protected override async convert(geometry: BufferGeometry) {
    if (this.option.useFastEdgesGeometry) {
      return new FastEdgesGeometry(geometry, this.option.edgeDetail);
    }
    return new EdgesGeometry(geometry, this.option.edgeDetail);
  }
}
