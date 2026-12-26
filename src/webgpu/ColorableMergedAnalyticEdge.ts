import {
  BufferGeometry,
  type Camera,
  type Intersection,
  LineSegments,
  Matrix4,
  Mesh,
  type Raycaster,
  type Scene,
} from "three";
import { ColorableMergedView } from "../ColorableMergedView.js";
import type { ColorableMergedEdgeParam, IColorableMergedEdge } from "../ColorableMergedEdge.js";
import { EdgeGeometryMerger } from "../merger/index.js";
import { SegmentTextureGeometry } from "./SegmentTextureGeometry.js";

class AnalyticEdgeGeometryMerger extends EdgeGeometryMerger {
  protected override mergeGeometries(geometries: BufferGeometry[]): BufferGeometry {
    return SegmentTextureGeometry.merge(geometries);
  }

  protected override mergeGeometriesDeferred(
    geometries: BufferGeometry[],
  ): Promise<BufferGeometry> {
    return SegmentTextureGeometry.mergeInSlices(geometries);
  }

  /** SegmentTextureGeometry has the bounds of its chunks. */
  protected override computesSourceBounds(): boolean {
    return false;
  }
}

const localToClip = new Matrix4();

/**
 * Edge for {@link ColorableMergedAnalyticEdgeNodeMaterial}, which draws thin
 * lines without gaps on a renderer without `antialias`. Pass the class as
 * `edgeClass` of ColorableMergedView. It renders with that material only.
 *
 * Raycasting gives the results of ColorableMergedEdge.
 */
export class ColorableMergedAnalyticEdge extends Mesh implements IColorableMergedEdge {
  readonly geometryMerger: EdgeGeometryMerger;
  private readonly raycastTarget = new LineSegments(new BufferGeometry());

  /**
   * @throws Error if `option.edgeWorkerPool` is set and `option.useFastEdgesGeometry` is not true.
   */
  constructor(option: ColorableMergedEdgeParam) {
    super();
    this.geometryMerger = new AnalyticEdgeGeometryMerger(this, option);
  }

  /**
   * three.js sorts transparent objects by the center of the bounding sphere,
   * then by id. A line that is drawn before its body disappears behind it, so
   * the sphere takes the center of the body.
   */
  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    const { geometry, parent } = this;
    if (!(geometry instanceof SegmentTextureGeometry)) return;
    if (!(parent instanceof ColorableMergedView) || parent.body?.parent !== parent) return;
    const body = parent.body.geometry;
    if (body.boundingSphere === null) body.computeBoundingSphere();
    const center = body.boundingSphere?.center;
    if (center !== undefined && geometry.boundingSphere?.center.equals(center) !== true) {
      geometry.moveBoundingSphere(center);
    }
  }

  override onBeforeRender(_renderer: unknown, _scene: Scene, camera: Camera): void {
    const { geometry } = this;
    if (!(geometry instanceof SegmentTextureGeometry)) return;
    if (!this.frustumCulled) {
      geometry.selectAllChunks();
      return;
    }
    localToClip
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(this.matrixWorld);
    geometry.selectChunksInViewport(localToClip);
  }

  override raycast(raycaster: Raycaster, intersects: Intersection[]): void {
    const { geometry, raycastTarget } = this;
    if (!(geometry instanceof SegmentTextureGeometry)) return;
    raycastTarget.geometry.setAttribute("position", geometry.points);
    raycastTarget.geometry.boundingSphere = geometry.boundingSphere;
    raycastTarget.matrixWorld = this.matrixWorld;
    raycastTarget.scale.copy(this.scale);
    const start = intersects.length;
    raycastTarget.raycast(raycaster, intersects);
    for (let i = start; i < intersects.length; i++) intersects[i].object = this;
  }
}
