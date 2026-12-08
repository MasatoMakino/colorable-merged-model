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

  public override async add(geometry: BufferGeometry, colorMap: TweenableColorMap, index: number) {
    this.assertMutable();
    this.sources.push({ geometry, uniformIndex: colorMap.getUniformIndex(index) });
  }

  public override clearSourceGeometries(): void {
    super.clearSourceGeometries();
    this.sources.length = 0;
  }

  /**
   * A second call before the promise settles throws: both calls would read
   * the same sources and merge the edges twice.
   */
  override async merge(): Promise<void> {
    this.assertMutable();
    this.isMergePending = true;
    try {
      await this.generateEdges();
    } finally {
      this.isMergePending = false;
    }
    this.applyMerge();
  }

  /**
   * Generate and merge the edges after the current task ends.
   *
   * object3D leaves its parent until the edge geometry is set: an empty
   * LineSegments makes raycasting throw, and WebGLNodesHandler keeps the
   * shader that it built for a geometry without attributes. object3D returns
   * to the same parent when the promise resolves. When the generation fails,
   * the promise rejects and object3D stays detached.
   */
  async mergeDeferred(): Promise<void> {
    this.assertMutable();
    const parent = this.object3D.parent;
    parent?.remove(this.object3D);
    this.isMergePending = true;
    try {
      // The edges never appear within the calling task, as with a generation in a worker.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await this.generateEdges();
    } finally {
      this.isMergePending = false;
    }
    this.applyMerge();
    if (this.geometries.length > 0) {
      parent?.add(this.object3D);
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
