import { BoxGeometry } from "three";
import { describe, expect, test } from "vitest";
import { ColorableMergedView, TweenableColorMap } from "../src";

describe("ColorableMergedView", () => {
  const generateView = () => {
    return new ColorableMergedView({
      bodyOption: { color: [1, 1, 1, 1] },
      edgeOption: { color: [1, 1, 1, 1] },
    });
  };

  test("a view without bodyOption and edgeOption has no body and no edge", async () => {
    const view = new ColorableMergedView({});
    expect(view.body).toBeUndefined();
    expect(view.edge).toBeUndefined();
  });

  test("getGeometryID() reads the id from a name of the form prefix_category_id", () => {
    const view = generateView();
    const id = view.getGeometryID("test_1_2");
    expect(id).toStrictEqual(2);
  });

  test("getGeometryID() throws for a name without the id part", () => {
    const view = generateView();
    expect(() => view.getGeometryID("test_1")).toThrowError();
  });

  test("merge() builds the object3D of the body and the edge", async () => {
    const view = generateView();
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    await view.body?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      bodyMap,
      1,
    );
    await view.edge?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      edgeMap,
      1,
    );

    await view.merge();
    expect(view.body?.geometryMerger.object3D).not.toBeUndefined();
    expect(view.edge?.geometryMerger.object3D).not.toBeUndefined();
  });

  test("merge() of a view without body and edge resolves", async () => {
    const view = new ColorableMergedView({});
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    await view.body?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      bodyMap,
      1,
    );
    await view.edge?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      edgeMap,
      1,
    );

    await view.merge();
    expect(view.body).toBeUndefined();
    expect(view.edge).toBeUndefined();
  });

  test("clearSourceGeometries() releases the pre-merge geometries of both the body and the edge merger, so neither keeps a duplicate of the merged data", async () => {
    const view = generateView();
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    await view.body?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      bodyMap,
      1,
    );
    await view.edge?.geometryMerger.add(
      new BoxGeometry(1, 1, 1, 1, 1, 1),
      edgeMap,
      1,
    );
    await view.merge();

    view.clearSourceGeometries();

    expect(view.body?.geometryMerger.geometries.length).toStrictEqual(0);
    expect(view.edge?.geometryMerger.geometries.length).toStrictEqual(0);
  });

  test("should not have parent elements when no geometries are added", async () => {
    const view = generateView();
    await view.merge();
    expect(view.body?.geometryMerger.object3D.parent).toBeFalsy();
    expect(view.edge?.geometryMerger.object3D.parent).toBeFalsy();
  });
});
