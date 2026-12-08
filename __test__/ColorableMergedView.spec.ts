import { BoxGeometry, BufferGeometry } from "three";
import { describe, expect, test } from "vite-plus/test";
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
    await view.body?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), bodyMap, 1);
    await view.edge?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), edgeMap, 1);

    await view.merge();
    expect(view.body?.geometryMerger.object3D).not.toBeUndefined();
    expect(view.edge?.geometryMerger.object3D).not.toBeUndefined();
  });

  test("merge() of a view without body and edge resolves", async () => {
    const view = new ColorableMergedView({});
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    await view.body?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), bodyMap, 1);
    await view.edge?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), edgeMap, 1);

    await view.merge();
    expect(view.body).toBeUndefined();
    expect(view.edge).toBeUndefined();
  });

  test("clearSourceGeometries() releases the pre-merge geometries of both the body and the edge merger, so neither keeps a duplicate of the merged data", async () => {
    const view = generateView();
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    await view.body?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), bodyMap, 1);
    await view.edge?.geometryMerger.add(new BoxGeometry(1, 1, 1, 1, 1, 1), edgeMap, 1);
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

describe("ColorableMergedView.mergeWithDeferredEdges", () => {
  const addBoxes = async (view: ColorableMergedView) => {
    const bodyMap = new TweenableColorMap("colors");
    const edgeMap = new TweenableColorMap("colors");
    for (const id of [1, 2]) {
      bodyMap.add([1, 1, 1, 1], id);
      edgeMap.add([1, 1, 1, 1], id);
      const geometry = new BoxGeometry(1, 1, 1, 1, 1, 1).translate(id * 2, 0, 0);
      await view.body?.geometryMerger.add(geometry, bodyMap, id);
      await view.edge?.geometryMerger.add(geometry, edgeMap, id);
    }
  };

  const generateView = (useFastEdgesGeometry: boolean) =>
    new ColorableMergedView({
      bodyOption: { color: [1, 1, 1, 1] },
      edgeOption: { color: [1, 1, 1, 1], useFastEdgesGeometry },
    });

  test("the body geometry is set when the call returns and the edge joins the view only when the promise resolves, so the application can show the body before the edges exist", async () => {
    const view = generateView(true);
    await addBoxes(view);

    const merged = view.mergeWithDeferredEdges();
    expect(view.body?.geometry.getAttribute("position")).toBeDefined();
    expect(view.edge?.parent).toBeNull();

    await merged;
    expect(view.edge?.parent).toBe(view);
    expect(view.edge?.geometry.getAttribute("position")).toBeDefined();
  });

  test.each([true, false])(
    "the edge geometry equals the result of merge() (useFastEdgesGeometry: %s), so switching to the deferred merge changes no line or color",
    async (useFastEdgesGeometry) => {
      const deferred = generateView(useFastEdgesGeometry);
      await addBoxes(deferred);
      await deferred.mergeWithDeferredEdges();

      const eager = generateView(useFastEdgesGeometry);
      await addBoxes(eager);
      await eager.merge();

      for (const name of ["position", ColorableMergedView.MODEL_INDEX]) {
        expect(deferred.edge?.geometry.getAttribute(name).array).toStrictEqual(
          eager.edge?.geometry.getAttribute(name).array,
        );
      }
    },
  );

  test("an edge without source geometries stays out of the view, as with merge()", async () => {
    const view = generateView(true);
    const bodyMap = new TweenableColorMap("colors");
    bodyMap.add([1, 1, 1, 1], 1);
    await view.body?.geometryMerger.add(new BoxGeometry(), bodyMap, 1);

    await view.mergeWithDeferredEdges();
    expect(view.body?.parent).toBe(view);
    expect(view.edge?.parent).toBeNull();
  });

  test("add(), merge(), clearSourceGeometries(), and a second call throw while the edges are pending, because the pending merge still reads the source geometries", async () => {
    const view = generateView(true);
    await addBoxes(view);
    const merged = view.mergeWithDeferredEdges();

    const edgeMap = new TweenableColorMap("colors");
    edgeMap.add([1, 1, 1, 1], 3);
    await expect(view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 3)).rejects.toThrow();
    await expect(view.edge?.geometryMerger.merge()).rejects.toThrow();
    await expect(view.mergeWithDeferredEdges()).rejects.toThrow();
    expect(() => view.clearSourceGeometries()).toThrow();

    await merged;
    expect(view.edge?.parent).toBe(view);
  });

  test("a failed edge generation rejects the promise and keeps the edge out of the view, so no empty edge is rendered or raycast", async () => {
    const view = new ColorableMergedView({ edgeOption: { color: [1, 1, 1, 1] } });
    const edgeMap = new TweenableColorMap("colors");
    edgeMap.add([1, 1, 1, 1], 1);
    await view.edge?.geometryMerger.add(new BufferGeometry(), edgeMap, 1);

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow();
    expect(view.edge?.parent).toBeNull();
  });
});
