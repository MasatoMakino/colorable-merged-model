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
 * merge runs, so `geometries` holds the edge geometries after merge(), not
 * after add().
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

  public override clearSourceGeometries(): void {
    super.clearSourceGeometries();
    this.sources.length = 0;
  }

  /**
   * A second call before the promise settles throws: both calls would read
   * the same sources and merge the edges twice. When the generation fails,
   * object3D leaves its parent, as with {@link mergeDeferred}.
   */
  override async merge(): Promise<void> {
    this.assertMutable();
    await this.generateEdgesWhilePending(false);
    this.applyMerge();
  }

  /**
   * Generate and merge the edges after the current task ends.
   *
   * object3D leaves its parent until the edge geometry is set: an empty
   * LineSegments makes raycasting throw, and WebGLNodesHandler keeps the
   * shader that it built for a geometry without attributes. When the promise
   * resolves, object3D returns to the same parent, unless the caller has added
   * it to another parent meanwhile. When the generation fails, the promise
   * rejects and object3D stays detached.
   */
  async mergeDeferred(): Promise<void> {
    this.assertMutable();
    const parent = this.object3D.parent;
    parent?.remove(this.object3D);
    await this.generateEdgesWhilePending(true);
    this.applyMerge();
    if (this.geometries.length > 0 && this.object3D.parent === null) {
      parent?.add(this.object3D);
    }
  }

  private async generateEdgesWhilePending(deferred: boolean): Promise<void> {
    this.mergePending = true;
    try {
      if (deferred) {
        // The edges never appear within the calling task, as with a generation in a worker.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await this.generateEdges();
    } catch (error) {
      this.object3D.parent?.remove(this.object3D);
      throw error;
    } finally {
      this.mergePending = false;
    }
  }

  /**
   * The edges enter `geometries` in add() order, whatever order the
   * conversions complete in.
   */
  private async generateEdges(): Promise<void> {
    const converted = await Promise.all(
      this.sources.map((source) => this.toMergeSource(source.geometry, source.uniformIndex)),
    );
    this.sources.length = 0;
    this.geometries.push(...converted);
  }

  protected override async convert(geometry: BufferGeometry) {
    if (this.option.useFastEdgesGeometry) {
      return new FastEdgesGeometry(geometry, this.option.edgeDetail);
    }
    return new EdgesGeometry(geometry, this.option.edgeDetail);
  }
}
