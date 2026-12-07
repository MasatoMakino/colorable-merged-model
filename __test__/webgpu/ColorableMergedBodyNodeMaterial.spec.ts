import { TweenableColorTicker } from "@masatomakino/tweenable-color";
import * as TWEEN from "@tweenjs/tween.js";
import { describe, expect, it } from "vite-plus/test";
import { TweenableColorMap } from "../../src/index.js";
import { ColorableMergedBodyNodeMaterial } from "../../src/webgpu/index.js";

describe("ColorableMergedBodyNodeMaterial", () => {
  it("constructor", () => {
    const colorMap = new TweenableColorMap("colors");
    colorMap.add([0, 0, 0, 0], 1);
    const materlal = new ColorableMergedBodyNodeMaterial(colorMap);
    expect(materlal).toBeInstanceOf(ColorableMergedBodyNodeMaterial);
  });

  it("should throw error when generating empty color map", () => {
    const colorMap = new TweenableColorMap("colors");
    expect(() => new ColorableMergedBodyNodeMaterial(colorMap)).toThrow();
  });

  // The node material has no `uniforms` object, so the map must reach its array through updateUniform.
  it("changeColor() of the color map reaches the uniform array of the node material", () => {
    const colorMap = new TweenableColorMap("colors");
    colorMap.add([0, 0, 0, 0], 1);
    colorMap.add([0, 0, 0, 0], 2);
    const material = new ColorableMergedBodyNodeMaterial(colorMap, { colorSpace: "srgb-linear" });

    colorMap.changeColor([1, 1, 1, 1], 2, {
      duration: 1,
      now: 0,
      easing: TWEEN.Easing.Linear.None,
    });
    TweenableColorTicker.update(1);

    expect(material.indexedColors[colorMap.getUniformIndex(1)].toArray()).toStrictEqual([
      0, 0, 0, 0,
    ]);
    expect(material.indexedColors[colorMap.getUniformIndex(2)].toArray()).toStrictEqual([
      1, 1, 1, 1,
    ]);
  });
});
