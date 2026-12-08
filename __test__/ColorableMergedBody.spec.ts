import { BoxGeometry, Group } from "three";
import { describe, expect, test, vi } from "vite-plus/test";
import { ColorableMergedBody, TweenableColorMap } from "../src";
import { testColorableMergedObjects } from "./ColorableMergedObjects";

describe("ColorableMergedBody", () => {
  testColorableMergedObjects(
    () => new ColorableMergedBody({ color: [1, 1, 1, 1] }),
    "ColorableMergedBody",
  );

  test("merge() of geometries that cannot be merged rejects, removes the body from its parent, and settles the merger, so no body without a merged geometry is rendered and a retry rejects", async () => {
    // mergeGeometries() reports the mismatch on console.error before it returns null.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = new ColorableMergedBody({ color: [1, 1, 1, 1] });
    const parent = new Group();
    parent.add(body);
    const colorMap = new TweenableColorMap("colors");
    await body.geometryMerger.add(new BoxGeometry(), colorMap, 1);
    await body.geometryMerger.add(new BoxGeometry().toNonIndexed(), colorMap, 2);

    await expect(body.geometryMerger.merge()).rejects.toThrow("cannot be merged");
    consoleError.mockRestore();
    expect(body.parent).toBeNull();
    await expect(body.geometryMerger.merge()).rejects.toThrow("merge() has settled");
  });

  test("an add() that is not awaited rejects when merge() settles before its conversion ends, so the caller learns that the geometry is not in the merged result", async () => {
    const body = new ColorableMergedBody({ color: [1, 1, 1, 1] });
    const colorMap = new TweenableColorMap("colors");
    await body.geometryMerger.add(new BoxGeometry(), colorMap, 1);

    const added = body.geometryMerger.add(new BoxGeometry(), colorMap, 2);
    await body.geometryMerger.merge();
    await expect(added).rejects.toThrow("merge() has settled");
  });
});
