import { LineSegments } from "three";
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
}

export class ColorableMergedEdge extends LineSegments {
  readonly geometryMerger: EdgeGeometryMerger;
  /**
   * @throws Error if `option.edgeWorkerPool` is set and `option.useFastEdgesGeometry` is not true.
   */
  constructor(option: ColorableMergedEdgeParam) {
    super();
    if (option.edgeWorkerPool !== undefined && option.useFastEdgesGeometry !== true) {
      throw new Error(
        "ColorableMergedEdge: edgeWorkerPool generates the output of FastEdgesGeometry, so it needs useFastEdgesGeometry: true",
      );
    }
    option.edgeDetail = option.edgeDetail ?? 7;
    this.geometryMerger = new EdgeGeometryMerger(this, option);
  }
}
