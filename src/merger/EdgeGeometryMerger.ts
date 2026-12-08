import { type BufferGeometry, EdgesGeometry } from "three";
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
        this.sources.map((source) => this.toMergeSource(source.geometry, source.uniformIndex)),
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

  protected override async convert(geometry: BufferGeometry) {
    if (this.option.useFastEdgesGeometry) {
      return new FastEdgesGeometry(geometry, this.option.edgeDetail);
    }
    return new EdgesGeometry(geometry, this.option.edgeDetail);
  }
}
