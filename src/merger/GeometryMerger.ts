import { BufferAttribute, type BufferGeometry } from "three";
import * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  type ColorableMergedBody,
  type ColorableMergedBodyParam,
  type ColorableMergedEdgeParam,
  ColorableMergedView,
  type IColorableMergedEdge,
  readGeometryCount,
  type TweenableColorMap,
} from "../index.js";

/**
 * ジオメトリのマージを担当するクラス。
 * add, convert, merge の3つの手順でジオメトリをマージする。
 * マージされたジオメトリは、コンストラクタで渡されたObject3Dに返される。
 */
export class GeometryMerger<Option extends ColorableMergedBodyParam | ColorableMergedEdgeParam> {
  readonly object3D: ColorableMergedBody | IColorableMergedEdge;
  readonly option: Option;
  private readonly geometries: BufferGeometry[] = [];
  private isMerged = false;
  protected mergePending = false;

  constructor(object3D: ColorableMergedBody | IColorableMergedEdge, option: Option) {
    this.object3D = object3D;
    this.option = option;
  }

  /**
   * True while a deferred merge has not set its geometry. add() and merge() reject
   * until it is false.
   */
  public get isMergePending(): boolean {
    return this.mergePending;
  }

  /**
   * Ownership contract: geometries passed to add() are handed over to the
   * merger. BodyGeometryMerger mutates them in place, and EdgeGeometryMerger
   * reads them when the merge runs, so keep them unchanged until the merge
   * settles. They are never rendered after merge(). The merger drops its
   * references when the merge settles and does not call `dispose()`;
   * disposing them, and releasing the caller's own references, stays with the caller.
   *
   * Rejects after a settled merge(), also when the merge settles before the
   * conversion of this geometry ends.
   */
  public async add(geometry: BufferGeometry, colorMap: TweenableColorMap, index: number) {
    this.assertMutable();
    const uniformIndex = colorMap.getUniformIndex(index);
    const source = await this.toMergeSource(geometry, uniformIndex);
    // A merge() that settled during the conversion never merges this source.
    this.assertMutable();
    this.geometries.push(source);
  }

  protected async toMergeSource(
    geometry: BufferGeometry,
    uniformIndex: number,
  ): Promise<BufferGeometry> {
    return this.withModelIndex(await this.convert(geometry), uniformIndex);
  }

  protected withModelIndex(
    convertedGeometry: BufferGeometry,
    uniformIndex: number,
  ): BufferGeometry {
    const n = readGeometryCount(convertedGeometry);
    // Float32 keeps the attribute a float input on every renderer, which the ShaderMaterials also declare.
    // NodeMaterials declare a 16-bit integer array as an integer input, but WebGL binds it as float.
    const attrArray = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      attrArray[i] = uniformIndex;
    }
    const attr = new BufferAttribute(attrArray, 1);
    convertedGeometry.setAttribute(ColorableMergedView.MODEL_INDEX, attr);
    return convertedGeometry;
  }

  protected async convert(geometry: BufferGeometry) {
    //Override this method in child class
    return geometry;
  }

  /**
   * The sources are released after a merge, so a second merge would detach
   * the merged object, or replace its geometry without disposing it.
   */
  protected assertMutable(): void {
    if (this.isMerged) {
      throw new Error("GeometryMerger: merge() has settled; add() and merge() are not allowed");
    }
    if (this.mergePending) {
      throw new Error(
        "GeometryMerger: a merge is pending; add() and merge() are not allowed until it settles",
      );
    }
  }

  /**
   * Rejects after a settled merge(), whether it resolved or rejected. An empty
   * merge also settles the merger: it removes object3D from its parent. When
   * the geometries cannot be merged, it rejects and removes object3D from its parent.
   */
  async merge(): Promise<void> {
    this.assertMutable();
    this.mergeSources();
  }

  /**
   * Merges the converted geometries synchronously, without the checks of
   * {@link assertMutable}. Returns and throws as {@link applyMerge}.
   */
  protected mergeSources(): boolean {
    try {
      return this.applyMerge(this.geometries);
    } finally {
      this.geometries.length = 0;
    }
  }

  /**
   * Called when a merge settles. add() and merge() reject afterwards.
   */
  protected markMerged(): void {
    this.isMerged = true;
  }

  /**
   * Returns true when it sets the merged geometry, and false when it removes
   * object3D from its parent because there is nothing to merge. Throws when
   * the geometries cannot be merged, and removes object3D from its parent, so
   * the object without a merged geometry is not rendered or raycast.
   */
  protected applyMerge(geometries: BufferGeometry[]): boolean {
    this.markMerged();
    if (geometries.length === 0) {
      this.object3D.parent?.remove(this.object3D);
      return false;
    }
    return this.setMergedGeometry(this.mergeGeometries(geometries));
  }

  protected mergeGeometries(geometries: BufferGeometry[]): BufferGeometry | null {
    return BufferGeometryUtils.mergeGeometries(geometries);
  }

  /**
   * Merges the converted geometries with `merge`, as {@link mergeSources}
   * does with three.js. The merger settles, and releases the geometries, when
   * the promise of `merge` settles. The caller sets `mergePending` until then.
   * A rejection of `merge` propagates and leaves object3D where it is.
   */
  protected async mergeSourcesWith(
    merge: (geometries: readonly BufferGeometry[]) => Promise<BufferGeometry | null>,
  ): Promise<boolean> {
    const geometries = this.geometries;
    try {
      if (geometries.length === 0) return this.applyMerge(geometries);
      let merged: BufferGeometry | null;
      try {
        merged = await merge(geometries);
      } finally {
        this.markMerged();
      }
      return this.setMergedGeometry(merged);
    } finally {
      geometries.length = 0;
    }
  }

  /** Throws, and removes object3D from its parent, when `merged` is null. */
  protected setMergedGeometry(merged: BufferGeometry | null): true {
    if (merged == null) {
      this.object3D.parent?.remove(this.object3D);
      throw new Error(
        "GeometryMerger: the geometries cannot be merged; they need compatible attributes, morph attributes, and index usage",
      );
    }
    this.object3D.geometry = merged;
    return true;
  }
}
