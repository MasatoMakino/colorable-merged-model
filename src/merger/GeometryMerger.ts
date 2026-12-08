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
  readonly geometries: BufferGeometry[] = [];
  private isSourceReleased = false;
  protected mergePending = false;

  constructor(object3D: ColorableMergedBody | ColorableMergedEdge, option: Option) {
    this.object3D = object3D;
    this.option = option;
  }

  /**
   * True while a merge is generating geometries. add(), merge(), and
   * clearSourceGeometries() throw until it is false.
   */
  public get isMergePending(): boolean {
    return this.mergePending;
  }

  /**
   * Release the merger's references to the geometries accumulated by
   * {@link add}. Call this after the final {@link merge}; subsequent
   * {@link add} and {@link merge} calls throw. It also throws while an edge
   * merge is pending, because that merge still reads the geometries.
   *
   * Ownership contract: geometries passed to {@link add} are handed over to the
   * merger. BodyGeometryMerger mutates them in place, and EdgeGeometryMerger
   * reads them when the merge runs, so keep them unchanged until the merge settles.
   * They are never rendered after {@link merge}, so the merger holds no GPU
   * resource for them and this method does not call `dispose()`; disposing the
   * originals, and any memory still reachable from the caller, remains the
   * caller's responsibility.
   */
  public clearSourceGeometries(): void {
    this.assertNotPending();
    this.geometries.length = 0;
    this.isSourceReleased = true;
  }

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
   * merge() removes object3D from its parent when geometries is empty.
   * Without this guard, a second merge() after the release would silently take
   * that branch and detach an already merged object.
   */
  protected assertMutable(): void {
    if (this.isSourceReleased) {
      throw new Error(
        "GeometryMerger: source geometries were released by clearSourceGeometries(); add()/merge() are no longer allowed",
      );
    }
    this.assertNotPending();
  }

  private assertNotPending(): void {
    if (this.mergePending) {
      throw new Error(
        "GeometryMerger: a merge is pending; add(), merge(), and clearSourceGeometries() are not allowed until it settles",
      );
    }
  }

  async merge(): Promise<void> {
    this.assertMutable();
    this.applyMerge();
  }

  protected applyMerge(): void {
    if (this.geometries.length === 0) {
      this.object3D.parent?.remove(this.object3D);
      return;
    }

    this.object3D.geometry = BufferGeometryUtils.mergeGeometries(this.geometries);
  }
}
