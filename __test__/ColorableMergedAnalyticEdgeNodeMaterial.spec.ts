import { describe, expect, it } from "vite-plus/test";
import { TweenableColorMap } from "../src/index.js";
import { ColorableMergedAnalyticEdgeNodeMaterial } from "../src/webgpu/index.js";

const createColorMap = () => {
  const colorMap = new TweenableColorMap("colors");
  colorMap.add([1, 0, 0, 0.5], 1);
  return colorMap;
};

describe("ColorableMergedAnalyticEdgeNodeMaterial", () => {
  it("draws lines of 1 pixel that write depth by default, because a line without depth disappears behind a body that is drawn later", () => {
    const material = new ColorableMergedAnalyticEdgeNodeMaterial(createColorMap());
    expect(material.linewidth).toBe(1);
    expect(material.depthWrite).toBe(true);
  });

  it("moves the lines toward the camera by default, because a renderer without antialias lets the body hide the pixels of a line on its outline", () => {
    const material = new ColorableMergedAnalyticEdgeNodeMaterial(createColorMap());
    expect(material.depthOffset).toBeGreaterThan(0);
  });

  it("depthOffset: 0 keeps the lines at their depth, so a scene can avoid lines that show through a face", () => {
    const material = new ColorableMergedAnalyticEdgeNodeMaterial(createColorMap(), {
      depthOffset: 0,
    });
    expect(material.depthOffset).toBe(0);
  });

  it("applies linewidth and depthWrite of the params", () => {
    const material = new ColorableMergedAnalyticEdgeNodeMaterial(createColorMap(), {
      linewidth: 2,
      depthWrite: false,
    });
    expect(material.linewidth).toBe(2);
    expect(material.depthWrite).toBe(false);
  });

  it("should throw error when generating empty color map", () => {
    const colorMap = new TweenableColorMap("colors");
    expect(() => new ColorableMergedAnalyticEdgeNodeMaterial(colorMap)).toThrow();
  });
});
