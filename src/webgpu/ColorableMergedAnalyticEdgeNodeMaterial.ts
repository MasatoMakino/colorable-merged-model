import type { TweenableColor } from "@masatomakino/tweenable-color";
import { DataTexture, DoubleSide, FloatType, RedFormat, RGBAFormat } from "three";
import {
  cameraNear,
  cameraProjectionMatrix,
  float,
  Fn,
  instanceIndex,
  int,
  ivec2,
  materialColor,
  materialLineWidth,
  materialOpacity,
  materialReference,
  max,
  min,
  mix,
  modelViewMatrix,
  screenCoordinate,
  screenSize,
  select,
  textureLoad,
  varying,
  vec2,
  vec4,
  vertexIndex,
  viewport,
  viewportCoordinate,
  viewportSize,
} from "three/tsl";
import {
  Color,
  type ColorSpace,
  InterpolationSamplingMode,
  InterpolationSamplingType,
  LineBasicNodeMaterial,
  type Node,
  type NodeFrame,
  type UniformArrayNode,
  type Vector4,
} from "three/webgpu";
import type { TweenableColorMap } from "../TweenableColorMap.js";
import { ColorableMergedBodyNodeMaterial } from "./ColorableMergedBodyNodeMaterial.js";
import type { ColorableMergedEdgeNodeMaterialParam } from "./ColorableMergedEdgeNodeMaterial.js";
import type { IColorableMergedNodeMaterial } from "./IColorableMergedNodeMaterial.js";
import {
  CHUNK_SEGMENTS,
  CHUNK_TEXTURE_WIDTH,
  SEGMENT_TEXTURE_WIDTH,
  type SegmentTextureGeometry,
} from "./SegmentTextureGeometry.js";

export interface ColorableMergedAnalyticEdgeNodeMaterialParam extends ColorableMergedEdgeNodeMaterialParam {
  /**
   * Line width in physical pixels. It can be less than 1. Default: 1, the width
   * of ColorableMergedEdge.
   */
  linewidth?: number;
  /**
   * Distance that the lines move toward the camera, so that the pixels of the
   * body do not hide them. The unit is the size of a physical pixel at the
   * depth of the line. For a `linewidth` above 1, it is multiplied by
   * `linewidth`. Lines closer than this behind a face show through it.
   * A renderer with `logarithmicDepthBuffer` ignores it. Default: 4.
   */
  depthOffset?: number;
}

/** The share of the full coverage below which a pixel is discarded, so that it writes no depth. */
const MIN_COVERAGE = 0.25;
/** Keeps the centers of the covered pixels inside the quad, in pixels. */
const QUAD_MARGIN = 0.01;

// Clip space points up, but viewportCoordinate points down.
const FLIP_Y = vec2(1, -1);
const OUTSIDE_CLIP_SPACE = vec4(2, 2, 2, 1);

const texelOf = (index: Node<"int">, width: number) => ivec2(index.mod(width), index.div(width));

/** Reads a texture of the geometry that is drawn, so that several edges can share a material. */
const loadFromGeometry = (
  key: "segmentTexture" | "chunkTexture",
  format: typeof RGBAFormat | typeof RedFormat,
  texel: ReturnType<typeof texelOf>,
) => {
  const placeholder = new DataTexture(new Float32Array(4), 1, 1, format, FloatType);
  return textureLoad(placeholder, texel).onObjectUpdate(
    ({ object }: NodeFrame) =>
      (object as unknown as { geometry: SegmentTextureGeometry }).geometry[key],
  );
};

const toClip = (point: Node<"vec4">): Node<"vec4"> =>
  cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(point.xyz, 1)));

/** Moves an end point that is behind the near plane to the near plane. */
const trimToNear = (point: Node<"vec4">, other: Node<"vec4">): Node<"vec4"> =>
  mix(
    point,
    other,
    select(
      point.w.lessThan(cameraNear).and(other.w.greaterThan(cameraNear)),
      cameraNear.sub(point.w).div(other.w.sub(point.w)),
      float(0),
    ),
  );

/**
 * The change of clip.z that moves a point toward the camera by a number of
 * pixels at its depth. It is the same at every depth, for a perspective and an
 * orthographic camera.
 */
const clipDepthOf = (pixels: Node<"float">): Node<"float"> => {
  const y = cameraProjectionMatrix.mul(vec4(0, 1, 0, 0));
  const z = cameraProjectionMatrix.mul(vec4(0, 0, 1, 0));
  const w = cameraProjectionMatrix.mul(vec4(0, 0, 0, 1));
  return z.z
    .mul(w.w)
    .sub(w.z.mul(z.w))
    .mul(pixels.mul(2).div(y.y.mul(viewportSize.y)));
};

const toPixel = (clip: Node<"vec4">): Node<"vec2"> =>
  clip.xy.div(clip.w).mul(FLIP_Y).add(1).mul(0.5).mul(viewportSize);

/**
 * Pixel center, relative to the upper left corner of the viewport. The viewport
 * of WebGLRenderer starts at the lower left corner of the screen, and
 * viewportCoordinate does not correct it.
 */
const pixelCenter = Fn((builder: { renderer: unknown }) =>
  (builder.renderer as { isWebGLRenderer?: boolean }).isWebGLRenderer
    ? vec2(
        viewportCoordinate.x,
        screenCoordinate.y.sub(screenSize.y).add(viewport.y).add(viewportSize.y),
      )
    : viewportCoordinate,
)() as unknown as Node<"vec2">;

const flat = <T extends "float" | "vec2" | "vec4">(node: Node<T>): Node<T> =>
  varying(node).setInterpolation(InterpolationSamplingType.FLAT, InterpolationSamplingMode.EITHER);

/**
 * Edge material that computes how much of each pixel the line covers, and uses
 * the coverage as alpha. A thin line has no gaps on a renderer without
 * `antialias`. On a renderer with `antialias`, the lines get thinner.
 *
 * It renders only ColorableMergedAnalyticEdge.
 *
 * The coverage follows AnalyticLineMaterial of `@masatomakino/threejs-shader-materials`.
 */
export class ColorableMergedAnalyticEdgeNodeMaterial
  extends LineBasicNodeMaterial
  implements IColorableMergedNodeMaterial
{
  readonly isColorableMergedMaterial: boolean = true;
  readonly indexedColors: Vector4[];
  readonly uniformsColorArray: UniformArrayNode<"vec4">;

  protected readonly colorConverter = new Color();
  colorSpace: ColorSpace;
  applyGammaToAlpha: boolean;
  /** See {@link ColorableMergedAnalyticEdgeNodeMaterialParam.depthOffset}. */
  depthOffset: number;

  constructor(
    readonly colors: TweenableColorMap,
    param?: ColorableMergedAnalyticEdgeNodeMaterialParam,
  ) {
    super();
    if (colors.getSize() === 0) {
      throw new Error(`ColorableMergedNodeMaterialには少なくとも1つ以上のTweenableColorが必要です。
          このMaterialに紐づけられたTweenableColoMapには1つもTweenableColorが登録されていません。`);
    }

    this.indexedColors = ColorableMergedBodyNodeMaterial.initColorUniformArray(colors.getSize());
    this.uniformsColorArray = ColorableMergedBodyNodeMaterial.initUniformsColorArray(
      this.indexedColors,
    );

    this.depthWrite = param?.depthWrite ?? true;
    this.transparent = true;
    this.side = DoubleSide;
    this.forceSinglePass = true;
    this.linewidth = param?.linewidth ?? 1;
    this.depthOffset = param?.depthOffset ?? 4;
    this.colorSpace = param?.colorSpace ?? "srgb";
    this.applyGammaToAlpha = param?.applyGammaToAlpha ?? false;

    this.setupLineNodes();

    colors.setMaterial(this);
    colors.updateUniformsAll();
  }

  private setupLineNodes(): void {
    const vertex = int(vertexIndex);
    const corner = vertex.mod(4);
    const isStart = corner.greaterThanEqual(2);
    const side = corner.mod(2).toFloat().mul(2).sub(1);
    const chunk = loadFromGeometry(
      "chunkTexture",
      RedFormat,
      texelOf(int(instanceIndex), CHUNK_TEXTURE_WIDTH),
    ).x.toInt();
    const startTexel = texelOf(
      chunk.mul(CHUNK_SEGMENTS).add(vertex.div(4)).mul(2),
      SEGMENT_TEXTURE_WIDTH,
    );
    const startLoad = loadFromGeometry("segmentTexture", RGBAFormat, startTexel);
    const startPoint = startLoad.toVar() as unknown as Node<"vec4">;
    const endPoint = startLoad.load(startTexel.add(ivec2(1, 0))).toVar() as unknown as Node<"vec4">;
    const modelIndex = startPoint.w;

    const clipStart = toClip(startPoint);
    const clipEnd = toClip(endPoint);
    const start = trimToNear(clipStart, clipEnd);
    const end = trimToNear(clipEnd, clipStart);
    const startPixel = toPixel(start);
    const segment = toPixel(end).sub(startPixel);
    const segmentLength = max(segment.length(), 1e-4);
    const direction = segment.div(segmentLength);

    const halfWidth = materialLineWidth.mul(0.5);
    const minCoverage = min(materialLineWidth, 1).mul(MIN_COVERAGE);
    // The coverage falls to 0 at 0.5 pixels beside the line, and at 1 pixel beyond its ends.
    const across = side.mul(halfWidth.add(0.5 + QUAD_MARGIN).sub(minCoverage));
    const along = select(isStart, float(-1), float(1)).mul(1 + QUAD_MARGIN - MIN_COVERAGE);
    const offset = vec2(direction.y.negate(), direction.x).mul(across).add(direction.mul(along));
    const corners = select(isStart, start, end);
    const depthOffset = (materialReference("depthOffset", "float") as unknown as Node<"float">).mul(
      max(materialLineWidth, 1),
    );
    this.vertexNode = select(
      modelIndex.lessThan(0),
      OUTSIDE_CLIP_SPACE,
      vec4(
        corners.xy.add(offset.mul(FLIP_Y).div(viewportSize).mul(2).mul(corners.w)),
        corners.z.add(clipDepthOf(depthOffset)),
        corners.w,
      ),
    );
    // For ClippingGroup and the fog.
    this.positionNode = select(isStart, startPoint.xyz, endPoint.xyz);

    const lineDirection = flat(direction);
    const fromStart = pixelCenter.sub(flat(startPixel));
    const travel = fromStart.dot(lineDirection);
    const distance = fromStart.dot(vec2(lineDirection.y.negate(), lineDirection.x)).abs();
    // Overlap of the line with a box that is 1 pixel wide.
    const coverage = min(distance.add(0.5), halfWidth)
      .sub(max(distance.sub(0.5), halfWidth.negate()))
      .clamp();
    const cap = min(travel, flat(segmentLength).sub(travel)).add(1).clamp();

    const color = flat(
      this.uniformsColorArray.element(max(modelIndex, 0).toInt()) as unknown as Node<"vec4">,
    );
    const alpha = materialOpacity.mul(color.w);
    this.colorNode = materialColor.mul(color.xyz);
    this.opacityNode = coverage.mul(cap).mul(alpha);
    // The discarded pixels write no depth, so an object that is drawn later fills them.
    this.alphaTestNode = minCoverage.mul(alpha);
  }

  /**
   * 指定されたuniformを更新する。
   * @param tweenableColor
   */
  updateUniform(tweenableColor: TweenableColor): void {
    ColorableMergedBodyNodeMaterial.updateUniform(
      this.colors,
      tweenableColor,
      this.indexedColors,
      this.colorSpace,
      this.applyGammaToAlpha,
      this.colorConverter,
    );
  }
}
