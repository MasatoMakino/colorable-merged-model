import { Mesh } from "three";
import type { EdgeWorkerPool } from "./EdgeWorkerPool.js";
import { BodyGeometryMerger } from "./index.js";

export interface ColorableMergedBodyParam {
  color: [number, number, number, number];
  /**
   * When the edges are deferred (`ColorableMergedView.mergeWithDeferredEdges`),
   * merges the body in short tasks and computes its bounds in this pool.
   * `merge()` does not use the pool. The body and the edge can share one pool.
   */
  edgeWorkerPool?: EdgeWorkerPool;
  /**
   * With `edgeWorkerPool`, sets the boundingBox and the boundingSphere of the
   * deferred body geometry to the values of `computeBoundingBox()` and
   * `computeBoundingSphere()`, so the first render does not compute them.
   * The body leaves its parent until the bounds are set, and its geometry
   * merges in short tasks after the calling task ends. Default: true. With
   * false, the body geometry merges in one task in the call and is set when
   * `mergeWithDeferredEdges` returns, and three.js computes the bounds when it
   * first needs them. Without `edgeWorkerPool`,
   * this has no effect.
   */
  computeBoundsInWorker?: boolean;
}
export class ColorableMergedBody extends Mesh {
  readonly geometryMerger: BodyGeometryMerger;
  constructor(option: ColorableMergedBodyParam) {
    super();
    this.geometryMerger = new BodyGeometryMerger(this, option);
  }
}
