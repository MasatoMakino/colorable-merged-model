import { BufferAttribute, type BufferGeometry } from "three";
import * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  type ColorableMergedBody,
  type ColorableMergedBodyParam,
  type ColorableMergedEdge,
  type ColorableMergedEdgeParam,
  ColorableMergedView,
  readGeometryCount,
  type TweenableColorMap,
} from "../index.js";

/**
 * ジオメトリのマージを担当するクラス。
 * add, convert, merge の3つの手順でジオメトリをマージする。
 * マージされたジオメトリは、コンストラクタで渡されたObject3Dに返される。
 */
export class GeometryMerger<Option extends ColorableMergedBodyParam | ColorableMergedEdgeParam> {
  readonly object3D: ColorableMergedBody | ColorableMergedEdge;
  readonly option: Option;
  private readonly geometries: BufferGeometry[] = [];
  private isMerged = false;
  protected mergePending = false;

  constructor(object3D: ColorableMergedBody | ColorableMergedEdge, option: Option) {
    this.object3D = object3D;
    this.option = option;
  }

  /**
   * True while a merge is generating geometries. add() and merge() throw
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
   * references when the merge succeeds and does not call `dispose()`;
   * disposing them, and releasing the caller's own references, stays with the caller.
   *
   * Throws after a successful merge().
   */
  public async add(geometry: BufferGeometry, colorMap: TweenableColorMap, index: number) {
    this.assertMutable();
    const uniformIndex = colorMap.getUniformIndex(index);
    this.geometries.push(await this.toMergeSource(geometry, uniformIndex));
  }

  protected async toMergeSource(
    geometry: BufferGeometry,
    uniformIndex: number,
  ): Promise<BufferGeometry> {
    const convertedGeometry = await this.convert(geometry);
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
      throw new Error("GeometryMerger: merge() has completed; add() and merge() are not allowed");
    }
    if (this.mergePending) {
      throw new Error(
        "GeometryMerger: a merge is pending; add() and merge() are not allowed until it settles",
      );
    }
  }

  /**
   * Throws after a successful merge(). An empty merge also completes the
   * merger: it removes object3D from its parent.
   */
  async merge(): Promise<void> {
    this.assertMutable();
    this.applyMerge(this.geometries);
    this.geometries.length = 0;
  }

  /**
   * Returns true when it sets the merged geometry, and false when it removes
   * object3D from its parent because there is nothing to merge.
   */
  protected applyMerge(geometries: BufferGeometry[]): boolean {
    const hasGeometry = geometries.length > 0;
    if (hasGeometry) {
      this.object3D.geometry = BufferGeometryUtils.mergeGeometries(geometries);
    } else {
      this.object3D.parent?.remove(this.object3D);
    }
    this.isMerged = true;
    return hasGeometry;
  }
}
