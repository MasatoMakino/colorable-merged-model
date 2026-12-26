import { type BufferGeometry, LineSegments, type Material, type Object3D } from "three";
import type { EdgeWorkerPool } from "./EdgeWorkerPool.js";
import { EdgeGeometryMerger } from "./index.js";

export interface ColorableMergedEdgeParam {
  edgeDetail?: number;
  color: [number, number, number, number];
  useFastEdgesGeometry?: boolean;
  /**
   * Generates the edges of large geometries in this pool when the edges are
   * deferred (`ColorableMergedView.mergeWithDeferredEdges`). The output is the
   * same as FastEdgesGeometry, so it needs `useFastEdgesGeometry: true`.
   * `merge()` does not use the pool. Several edges can share one pool.
   */
  edgeWorkerPool?: EdgeWorkerPool;
  /**
   * With `edgeWorkerPool`, sets the boundingBox and the boundingSphere of the
   * deferred edge geometry, so the first render does not compute them. Each
   * source gets its bounds where its edges are generated, in a worker or on
   * the main thread. The boundingBox equals that of `computeBoundingBox()`.
   * The boundingSphere has the center of `computeBoundingSphere()`, which sets
   * the draw order of transparent objects, and a radius that encloses the
   * spheres of the sources. With several sources, the radius can exceed that
   * of `computeBoundingSphere()`. Default: true. With false, three.js computes
   * both when it first needs them. Without `edgeWorkerPool`, this has no effect.
   */
  computeBoundsInWorker?: boolean;
}

/** The edge object of a ColorableMergedView. */
export interface IColorableMergedEdge extends Object3D {
  geometry: BufferGeometry;
  material: Material | Material[];
  readonly geometryMerger: EdgeGeometryMerger;
}

export type ColorableMergedEdgeClass<Edge extends IColorableMergedEdge> = new (
  option: ColorableMergedEdgeParam,
) => Edge;

export class ColorableMergedEdge extends LineSegments implements IColorableMergedEdge {
  readonly geometryMerger: EdgeGeometryMerger;
  /**
   * @throws Error if `option.edgeWorkerPool` is set and `option.useFastEdgesGeometry` is not true.
   */
  constructor(option: ColorableMergedEdgeParam) {
    super();
    this.geometryMerger = new EdgeGeometryMerger(this, option);
  }
}
