import { BoxGeometry, Group } from "three";
import { describe, expect, test } from "vite-plus/test";
import {
  type ColorableMergedBody,
  type ColorableMergedEdge,
  ColorableMergedView,
  TweenableColorMap,
} from "../src";

export const testColorableMergedObjects = (
  target: ColorableMergedBody | ColorableMergedEdge,
  targetName: string,
) => {
  describe(`${targetName} generate test`, () => {
    test("merge() with no added geometry resolves and keeps no source geometry", async () => {
      await target.geometryMerger.merge();
      expect(target.geometryMerger.geometries.length).toStrictEqual(0);
    });

    test("merge() keeps the added geometry and builds the merged geometry", async () => {
      const colorMap = new TweenableColorMap("colors");
      await target.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), colorMap, 1);
      await target.geometryMerger.merge();
      expect(target.geometryMerger.geometries.length).toStrictEqual(1);
      expect(target.geometry).not.toBeUndefined();
    });

    // Discard condition: three r187 declares a Uint16Array attribute as a uint input in NodeMaterial shaders,
    // while WebGLRenderer and WebGLBackend bind it as float, so the WebGL paths draw nothing.
    // Change the array type when both sides agree on 16-bit integer attributes.
    test("MODEL_INDEX is a Float32Array, so that ShaderMaterial and NodeMaterial shaders on every WebGL path read it as float", () => {
      const attribute = target.geometry.getAttribute(ColorableMergedView.MODEL_INDEX);
      expect(attribute.array).toBeInstanceOf(Float32Array);
    });

    // The tests below share the target merged by the test above and run in order:
    // the release happens once, and the following two observe that state.
    test("clearSourceGeometries() drops the pre-merge geometries but keeps the merged result usable", () => {
      target.geometryMerger.clearSourceGeometries();
      expect(target.geometryMerger.geometries.length).toStrictEqual(0);
      expect(target.geometry).not.toBeUndefined();
    });

    test("add() after clearSourceGeometries() rejects, because the released merger can no longer produce a complete merge result", async () => {
      const colorMap = new TweenableColorMap("colors");
      await expect(
        target.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), colorMap, 2),
      ).rejects.toThrow();
    });

    test("merge() after clearSourceGeometries() rejects instead of silently removing the object from its parent", async () => {
      const parent = new Group();
      parent.add(target);

      await expect(target.geometryMerger.merge()).rejects.toThrow();
      expect(target.parent).toBe(parent);
    });
  });
};
