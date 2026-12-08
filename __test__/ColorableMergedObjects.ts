import { BoxGeometry, Group } from "three";
import { describe, expect, test } from "vite-plus/test";
import {
  type ColorableMergedBody,
  type ColorableMergedEdge,
  ColorableMergedView,
  TweenableColorMap,
} from "../src";

export const testColorableMergedObjects = (
  createTarget: () => ColorableMergedBody | ColorableMergedEdge,
  targetName: string,
) => {
  const addBox = (target: ColorableMergedBody | ColorableMergedEdge, index: number) =>
    target.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      new TweenableColorMap("colors"),
      index,
    );

  const createMergedTarget = async () => {
    const target = createTarget();
    await addBox(target, 1);
    await target.geometryMerger.merge();
    return target;
  };

  describe(`${targetName} generate test`, () => {
    test("merge() with no added geometry removes the object from its parent, so no empty object is rendered or raycast", async () => {
      const target = createTarget();
      const parent = new Group();
      parent.add(target);

      await target.geometryMerger.merge();
      expect(target.parent).toBeNull();
    });

    test("merge() sets the merged geometry, so the object renders the added geometry", async () => {
      const target = await createMergedTarget();
      expect(target.geometry.getAttribute("position")).toBeDefined();
    });

    // Discard condition: three r187 declares a Uint16Array attribute as a uint input in NodeMaterial shaders,
    // while WebGLRenderer and WebGLBackend bind it as float, so the WebGL paths draw nothing.
    // Change the array type when both sides agree on 16-bit integer attributes.
    test("MODEL_INDEX is a Float32Array, so that ShaderMaterial and NodeMaterial shaders on every WebGL path read it as float", async () => {
      const target = await createMergedTarget();
      const attribute = target.geometry.getAttribute(ColorableMergedView.MODEL_INDEX);
      expect(attribute.array).toBeInstanceOf(Float32Array);
    });

    test("add() after merge() rejects, because the merger released its sources and can no longer produce a complete merge result", async () => {
      const target = await createMergedTarget();
      await expect(addBox(target, 2)).rejects.toThrow();
    });

    test("a second merge() rejects and keeps the merged object, so it neither detaches the object nor replaces its geometry without disposing it", async () => {
      const target = await createMergedTarget();
      const parent = new Group();
      parent.add(target);
      const geometry = target.geometry;

      await expect(target.geometryMerger.merge()).rejects.toThrow();
      expect(target.parent).toBe(parent);
      expect(target.geometry).toBe(geometry);
    });

    test("merge() after an empty merge() rejects, so a later merge cannot set a geometry on an object that already left its parent", async () => {
      const target = createTarget();
      await target.geometryMerger.merge();
      await expect(target.geometryMerger.merge()).rejects.toThrow();
    });
  });
};
