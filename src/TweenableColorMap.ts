import { TweenableColor, TweenableColorTicker } from "@masatomakino/tweenable-color";
import { Easing } from "@tweenjs/tween.js";
import { EventEmitter } from "eventemitter3";
import type { ShaderMaterial, Vector4 } from "three";

/**
 * 色uniformを自身で更新するマテリアル。
 * TweenableColorMapは、ShaderMaterialのuniformを直接書き換える代わりにupdateUniformを呼ぶ。
 */
export interface TweenableColorUniformUpdater {
  updateUniform(tweenableColor: TweenableColor): void;
}

export class TweenableColorMap extends EventEmitter {
  readonly colors: Map<string, TweenableColor> = new Map();
  private material?: ShaderMaterial | TweenableColorUniformUpdater;

  /**
   * コンストラクタ
   * @param uniformName このColorMapが操作するuniform名。ShaderMaterialを継承した場合、マテリアル側に同名のuniformが必要。
   */
  constructor(readonly uniformName: string) {
    super();
    TweenableColorTicker.start();
  }

  setMaterial(material: ShaderMaterial | TweenableColorUniformUpdater) {
    this.material = material;
  }

  static getColorMapKey(id: number): string {
    return `${id}`;
  }

  add(defaultColor: [number, number, number, number], id: number): void {
    const tweenableColor = new TweenableColor(
      defaultColor[0] * 255,
      defaultColor[1] * 255,
      defaultColor[2] * 255,
      defaultColor[3],
    );

    this.colors.set(TweenableColorMap.getColorMapKey(id), tweenableColor);
    tweenableColor.on("onUpdate", () => {
      this.updateUniform(tweenableColor);
    });
  }

  get(id: number): TweenableColor | undefined {
    return this.colors.get(TweenableColorMap.getColorMapKey(id));
  }

  getUniformIndex(id: number): number {
    return [...this.colors.keys()].indexOf(TweenableColorMap.getColorMapKey(id));
  }

  getUniformIndexFromColor(color: TweenableColor): number {
    return [...this.colors.values()].indexOf(color);
  }

  getSize(): number {
    return this.colors.size;
  }

  /**
   * 指定されたidの色を変更する。
   * @param id
   * @param color max 1.0 ~ min 0.0 [r, g, b, a]
   * @param option
   */
  changeColor(
    color: [number, number, number, number],
    id: number,
    option?: {
      duration?: number;
      easing?: (t: number) => number;
      now?: number;
    },
  ): void {
    option = option ?? {};
    option.now ??= performance.now();
    option.duration ??= 1000;
    option.easing ??= Easing.Cubic.Out;

    const tweenableColor = this.get(id);

    tweenableColor?.change(
      color[0] * 255,
      color[1] * 255,
      color[2] * 255,
      color[3],
      option.duration,
      { easing: option.easing, startTime: option.now },
    );
  }

  public updateUniformsAll(): void {
    this.colors.forEach((color) => {
      this.updateUniform(color);
    });
  }

  /**
   * このカラーマップに紐づけられたマテリアルのuniformを更新する。
   * 対象となるuniformは、uniformNameで指定されたもの。
   *
   * @param tweenableColor
   * @private
   */
  private updateUniform(tweenableColor: TweenableColor): void {
    if (this.material == null) return;

    if ("updateUniform" in this.material) {
      this.material.updateUniform(tweenableColor);
      return;
    }

    const colorUniform = this.material.uniforms[this.uniformName].value as Vector4[];
    if (colorUniform == null) {
      console.error(
        `対象のマテリアルに、${this.uniformName}という名前のuniformが存在しません。${this.material.name}のuniform生成処理にこの名前のuniformを追加してください。`,
      );
      return;
    }
    const index = this.getUniformIndexFromColor(tweenableColor);
    const colorAttribute = tweenableColor.getAttribute();
    colorUniform[index].set(...colorAttribute);
  }
}
