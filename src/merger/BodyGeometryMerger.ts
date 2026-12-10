import type { BufferGeometry } from "three";
import type { ColorableMergedBodyParam } from "../index.js";
import { detachFromParent } from "./detachFromParent.js";
import { GeometryMerger } from "./GeometryMerger.js";

export class BodyGeometryMerger extends GeometryMerger<ColorableMergedBodyParam> {
  protected override async convert(geometry: BufferGeometry) {
    geometry.deleteAttribute("uv");
    return geometry;
  }

  /**
   * Without `option.edgeWorkerPool`, or with `option.computeBoundsInWorker`
   * false, merges the geometries before the first await, as {@link merge}.
   *
   * Otherwise, object3D leaves its parent at once. The geometries merge in
   * short tasks after the current task ends, and a worker of the pool
   * computes the bounds of the merged geometry. object3D returns to the same
   * parent at its place among the siblings when the promise resolves, unless
   * the caller has added it to another parent meanwhile.
   * Until the geometry is set, add() and merge() reject and
   * `isMergePending` is true. Without sources, object3D stays detached, as
   * with {@link merge}. When the geometries cannot be merged or the pool
   * rejects, the promise rejects, and object3D stays detached without a
   * merged geometry.
   *
   * A merged geometry with morph targets, or with a position attribute that
   * is normalized or not a Float32Array, returns without bounds, and three.js
   * computes them.
   */
  async mergeDeferred(): Promise<void> {
    this.assertMutable();
    const pool = this.option.edgeWorkerPool;
    if (pool === undefined || this.option.computeBoundsInWorker === false) {
      this.mergeSources();
      return;
    }
    const reattach = detachFromParent(this.object3D);
    let merged: boolean;
    this.mergePending = true;
    try {
      merged = await this.mergeSourcesWith((geometries) =>
        pool.mergeGeometries(geometries, { computeBounds: true }),
      );
    } finally {
      this.mergePending = false;
    }
    if (merged) reattach();
  }
}
