import type { BufferGeometry } from "three";
import type { ColorableMergedBodyParam } from "../index.js";
import { detachFromParent } from "./detachFromParent.js";
import { GeometryMerger } from "./GeometryMerger.js";
import { readPoolPosition } from "./readPoolPosition.js";

/**
 * Returns the position array that the pool reads, or null when three.js
 * computes the bounds: an empty geometry, morph targets, or a position
 * attribute that {@link readPoolPosition} rejects.
 */
function readBoundsInput(geometry: BufferGeometry): Float32Array | null {
  // computeBoundingBox() of three.js also reads the morph targets, which the worker does not.
  if (geometry.morphAttributes.position !== undefined) return null;
  if (geometry.getAttribute("position").count === 0) return null;
  return readPoolPosition(geometry);
}

export class BodyGeometryMerger extends GeometryMerger<ColorableMergedBodyParam> {
  protected override async convert(geometry: BufferGeometry) {
    geometry.deleteAttribute("uv");
    return geometry;
  }

  /**
   * Without `option.edgeWorkerPool`, or with `option.computeBoundsInWorker`
   * false, merges the geometries before the first await, as {@link merge}.
   *
   * Otherwise, object3D leaves its parent at once. The geometries merge
   * after the current task ends, and the pool computes the bounds of the
   * merged geometry. object3D returns to the same parent at its place among
   * the siblings when the promise resolves, unless the caller has added it
   * to another parent meanwhile.
   * Until the geometries merge, add() and merge() reject and
   * `isMergePending` is true. Without sources, object3D stays detached, as
   * with {@link merge}. When the merge fails or the pool rejects, the promise
   * rejects and object3D stays detached.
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
      // The merge and the copy for the pool stay out of the task that calls this method.
      await new Promise((resolve) => setTimeout(resolve, 0));
      merged = this.mergeSources();
    } finally {
      this.mergePending = false;
    }
    if (!merged) return;
    const geometry = this.object3D.geometry;
    const position = readBoundsInput(geometry);
    if (position !== null) {
      const bounds = await pool.computeBounds(position);
      if (bounds === null) {
        throw new Error("BodyGeometryMerger: the pool returned no bounds for a non-empty geometry");
      }
      geometry.boundingBox = bounds.boundingBox;
      geometry.boundingSphere = bounds.boundingSphere;
    }
    reattach();
  }
}
