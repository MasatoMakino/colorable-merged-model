import { BoxGeometry, BufferGeometry, EdgesGeometry, Group } from "three";
import { describe, expect, test } from "vite-plus/test";
import { ColorableMergedView, FastEdgesGeometry, TweenableColorMap } from "../src";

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
    "merge() and mergeWithDeferredEdges() join the edges of each source in add() order with the color index of its id (useFastEdgesGeometry: %s), so each line keeps its color",
    async (useFastEdgesGeometry) => {
      const sourceEdges = [1, 2].map((id) => {
        const geometry = new BoxGeometry(1, 1, 1, 1, 1, 1).translate(id * 2, 0, 0);
        return useFastEdgesGeometry
          ? new FastEdgesGeometry(geometry, 7)
          : new EdgesGeometry(geometry, 7);
      });
      const expectedPosition = Float32Array.from(
        sourceEdges.flatMap((edges) => [...edges.getAttribute("position").array]),
      );
      const expectedModelIndex = Float32Array.from(
        sourceEdges.flatMap((edges, uniformIndex) =>
          Array.from({ length: edges.getAttribute("position").count }, () => uniformIndex),
        ),
      );

      const deferred = generateView(useFastEdgesGeometry);
      await addBoxes(deferred);
      await deferred.mergeWithDeferredEdges();

      const eager = generateView(useFastEdgesGeometry);
      await addBoxes(eager);
      await eager.merge();

      for (const view of [deferred, eager]) {
        expect(view.edge?.geometry.getAttribute("position").array).toStrictEqual(expectedPosition);
        expect(
          view.edge?.geometry.getAttribute(ColorableMergedView.MODEL_INDEX).array,
        ).toStrictEqual(expectedModelIndex);
      }
    },
  );

  test("a second merge() before the first settles throws, so the edges of the sources are not merged twice", async () => {
    const view = generateView(true);
    await addBoxes(view);

    const first = view.edge?.geometryMerger.merge();
    await expect(view.edge?.geometryMerger.merge()).rejects.toThrow();
    await first;
    expect(view.edge?.geometry.getAttribute("position").count).toStrictEqual(
      new FastEdgesGeometry(new BoxGeometry(1, 1, 1, 1, 1, 1), 7).getAttribute("position").count *
        2,
    );
  });

  test("an edge without source geometries stays out of the view, as with merge()", async () => {
    const view = generateView(true);
    const bodyMap = new TweenableColorMap("colors");
    bodyMap.add([1, 1, 1, 1], 1);
    await view.body?.geometryMerger.add(new BoxGeometry(), bodyMap, 1);

    await view.mergeWithDeferredEdges();
    expect(view.body?.parent).toBe(view);
    expect(view.edge?.parent).toBeNull();
  });

  test("add() and merge() throw while the edges are pending, because the pending merge still reads the source geometries", async () => {
    const view = generateView(true);
    await addBoxes(view);
    const merged = view.mergeWithDeferredEdges();

    const edgeMap = new TweenableColorMap("colors");
    edgeMap.add([1, 1, 1, 1], 3);
    await expect(view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 3)).rejects.toThrow();
    await expect(view.edge?.geometryMerger.merge()).rejects.toThrow();

    await merged;
    expect(view.edge?.parent).toBe(view);
  });

  test("a second view merge while the edges are pending rejects and keeps the rendered body geometry", async () => {
    const view = generateView(true);
    await addBoxes(view);
    const merged = view.mergeWithDeferredEdges();
    const bodyGeometry = view.body?.geometry;

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow();
    await expect(view.merge()).rejects.toThrow();
    expect(view.body?.geometry).toBe(bodyGeometry);

    await merged;
  });

  test("an edge that the application moves to another parent while pending stays there, so the merge does not override the application", async () => {
    const view = generateView(true);
    await addBoxes(view);
    const merged = view.mergeWithDeferredEdges();
    const otherParent = new Group();
    if (view.edge) otherParent.add(view.edge);

    await merged;
    expect(view.edge?.parent).toBe(otherParent);
  });

  test.each(["merge", "mergeWithDeferredEdges"] as const)(
    "the promise of %s() settles only after the edge merge settles, even when the body merge rejects, so the caller can act on the view after a rejection",
    async (method) => {
      const view = generateView(true);
      await addBoxes(view);
      await view.body?.geometryMerger.merge();

      await expect(view[method]()).rejects.toThrow();
      expect(view.edge?.geometryMerger.isMergePending).toBe(false);
      expect(view.edge?.parent).toBe(view);
    },
  );

  test("mergeWithDeferredEdges() on a merged view rejects and keeps the edge in the view with its geometry, so a repeated call does not hide the rendered edges", async () => {
    const view = generateView(true);
    await addBoxes(view);
    await view.mergeWithDeferredEdges();
    const edgeGeometry = view.edge?.geometry;

    await expect(view.mergeWithDeferredEdges()).rejects.toThrow();
    expect(view.edge?.parent).toBe(view);
    expect(view.edge?.geometry).toBe(edgeGeometry);
  });

  test("edge add() rejects a geometry without a position attribute, so the other sources still merge", async () => {
    const view = new ColorableMergedView({ edgeOption: { color: [1, 1, 1, 1] } });
    const edgeMap = new TweenableColorMap("colors");
    edgeMap.add([1, 1, 1, 1], 1);
    await expect(view.edge?.geometryMerger.add(new BufferGeometry(), edgeMap, 1)).rejects.toThrow();
    await view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 1);

    await view.mergeWithDeferredEdges();
    expect(view.edge?.parent).toBe(view);
  });

  // convert() is the documented override point of the mergers; replacing it stands in for a failing subclass.
  test.each(["merge", "mergeWithDeferredEdges"] as const)(
    "a failed edge generation in %s() rejects and leaves the edge out of the view, so no empty edge is rendered or raycast",
    async (method) => {
      const view = new ColorableMergedView({ edgeOption: { color: [1, 1, 1, 1] } });
      const edgeMap = new TweenableColorMap("colors");
      edgeMap.add([1, 1, 1, 1], 1);
      await view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 1);
      Object.assign(view.edge?.geometryMerger ?? {}, {
        convert: async () => {
          throw new Error("conversion failed");
        },
      });

      await expect(view[method]()).rejects.toThrow("conversion failed");
      expect(view.edge?.parent).toBeNull();
    },
  );

  test.each(["merge", "mergeWithDeferredEdges"] as const)(
    "a failed edge generation in %s() settles the edge merger, so a retry rejects instead of reading released sources",
    async (method) => {
      const view = new ColorableMergedView({ edgeOption: { color: [1, 1, 1, 1] } });
      const edgeMap = new TweenableColorMap("colors");
      edgeMap.add([1, 1, 1, 1], 1);
      await view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 1);
      Object.assign(view.edge?.geometryMerger ?? {}, {
        convert: async () => {
          throw new Error("conversion failed");
        },
      });
      await expect(view[method]()).rejects.toThrow("conversion failed");

      await expect(view.edge?.geometryMerger.add(new BoxGeometry(), edgeMap, 1)).rejects.toThrow();
      await expect(view[method]()).rejects.toThrow("merge() has settled");
    },
  );
});
