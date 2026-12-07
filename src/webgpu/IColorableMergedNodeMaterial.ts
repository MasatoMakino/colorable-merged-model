import type { ColorSpace, UniformArrayNode, Vector4 } from "three/webgpu";
import type { IColorableMergedMaterial } from "../material/IColorableMergedMaterial.js";
import type { TweenableColorUniformUpdater } from "../TweenableColorMap.js";

export interface IColorableMergedNodeMaterial
  extends IColorableMergedMaterial, TweenableColorUniformUpdater {
  readonly indexedColors: Vector4[];
  readonly uniformsColorArray: UniformArrayNode<"vec4">;
  name: string;
  /**
   * indexedColorsに注入される色空間
   * defaultは"srgb"
   *
   * シェーダー内部では、RGB値はColorManagement.workingColorSpaceの値で処理される。
   * ColorManagement.workingのデフォルトはsrgb-linear
   * このNodeMaterialは、シェーダーに渡す前に色をワーキングカラースペースの空間に変換する。
   */
  colorSpace: ColorSpace;
  /**
   * アルファ値にガンマ補正を適用するかどうか。defaultはfalse。
   * Photoshopのように、アルファ値にガンマ補正を適用する場合はtrueにする。
   */
  applyGammaToAlpha: boolean;
}
