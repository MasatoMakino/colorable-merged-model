import GUI from "lil-gui";
import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  type Material,
  NormalBlending,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import { WebGLNodesHandler } from "three/examples/jsm/tsl/WebGLNodesHandler.js";
import { WebGPURenderer } from "three/webgpu";
import {
  ColorableMergedEdge,
  type ColorableMergedEdgeClass,
  ColorableMergedView,
  type IColorableMergedEdge,
  TweenableColorMap,
} from "../src/index.js";
import {
  ColorableMergedAnalyticEdge,
  ColorableMergedAnalyticEdgeNodeMaterial,
  ColorableMergedBodyNodeMaterial,
  ColorableMergedEdgeNodeMaterial,
} from "../src/webgpu/index.js";
import { ColorSwitcher } from "./ColorSwitcher.js";
import { generateScene } from "./GenerateScene.js";

type RGBA = [number, number, number, number];

/** ColorSwitcher changes the colors of these IDs. */
type ColorId = 1 | -1;

interface ViewSource {
  geometries: [id: ColorId, geometry: BufferGeometry][];
  bodyColor: RGBA;
  edgeColor: RGBA;
  /** Thin bodies that are drawn on both sides, and add up. */
  additive?: boolean;
}

const query = new URLSearchParams(location.search);
const params = {
  scene: query.get("scene") ?? "boxes",
  boxesPerSide: Number(query.get("boxesPerSide") ?? 20),
  renderer: query.get("renderer") ?? "webgl",
  pixelRatio: Number(query.get("pixelRatio") ?? 1),
  antialias: query.get("antialias") === "true",
};

/** Boxes in 8 blocks. Blocks that share a face have different IDs. */
const createBoxes = (n: number): ViewSource["geometries"] => {
  const size = 0.1;
  const position = (i: number) => (i - n / 2) * size * 3;
  const isFirstHalf = (i: number) => i < n / 2;
  const boxes: ViewSource["geometries"] = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      for (let z = 0; z < n; z++) {
        const box = new BoxGeometry(size, size, size);
        const id = [x, y, z].filter(isFirstHalf).length % 2 === 0 ? 1 : -1;
        boxes.push([id, box.translate(position(x), position(y), position(z))]);
      }
    }
  }
  return boxes;
};

const scenes = new Map<string, () => ViewSource[]>([
  [
    "boxes",
    () => [
      {
        geometries: createBoxes(params.boxesPerSide),
        bodyColor: [1, 1, 1, 0.2],
        edgeColor: [1, 1, 1, 0.8],
      },
    ],
  ],
  [
    "additiveBoxes",
    () => [
      {
        geometries: createBoxes(params.boxesPerSide),
        bodyColor: [0, 1, 1, 0.05],
        edgeColor: [0, 1, 1, 0.85],
        additive: true,
      },
    ],
  ],
  // The sphere has no edges, so the body and the edges have different centers.
  [
    "opaque",
    () => [
      {
        geometries: [
          [1, new BoxGeometry(3, 3, 3).rotateY(0.6)],
          [-1, new SphereGeometry(1, 96, 48).translate(0, 0, 8)],
        ],
        bodyColor: [0.2, 0.2, 0.2, 1],
        edgeColor: [1, 1, 1, 1],
      },
    ],
  ],
  [
    "layers",
    () =>
      (
        [
          [1, 1, 1],
          [1, 0, 0],
          [0, 1, 1],
        ] as const
      ).map((color, i) => ({
        geometries: [
          [
            i % 2 === 0 ? 1 : -1,
            new BoxGeometry(5, 3, 1)
              .rotateY(0.4)
              .translate(i * 0.8 - 0.8, i * 0.6 - 0.6, i * 4 - 4),
          ],
        ],
        bodyColor: [...color, 0.3],
        edgeColor: [...color, 1],
      })),
  ],
]);

const buildViews = async <Edge extends IColorableMergedEdge>(
  sources: ViewSource[],
  edgeClass: ColorableMergedEdgeClass<Edge>,
  edgeMaterialClass: new (colors: TweenableColorMap) => Material,
): Promise<Group> => {
  const root = new Group();
  for (const { geometries, bodyColor, edgeColor, additive } of sources) {
    const view = new ColorableMergedView({
      bodyOption: { color: bodyColor },
      edgeOption: { color: edgeColor, useFastEdgesGeometry: true },
      edgeClass,
    });
    const bodyColors = new TweenableColorMap("colors");
    const edgeColors = new TweenableColorMap("colors");
    // Geometries share an ID: the size of the color table is limited by the uniforms of the GPU.
    for (const id of new Set(geometries.map(([id]) => id))) {
      bodyColors.add(bodyColor, id);
      edgeColors.add(edgeColor, id);
    }
    for (const [id, geometry] of geometries) {
      await view.body?.geometryMerger.add(geometry.clone(), bodyColors, id);
      await view.edge?.geometryMerger.add(geometry, edgeColors, id);
    }
    await view.merge();
    if (view.body) {
      view.body.material = new ColorableMergedBodyNodeMaterial(bodyColors, {
        side: additive ? DoubleSide : FrontSide,
        blending: additive ? AdditiveBlending : NormalBlending,
      });
    }
    if (view.edge) view.edge.material = new edgeMaterialClass(edgeColors);
    root.add(view);
  }
  return root;
};

const createRenderer = async () => {
  if (params.renderer === "webgpu") {
    const renderer = new WebGPURenderer({ antialias: params.antialias });
    await renderer.init();
    return renderer;
  }
  const renderer = new WebGLRenderer({ antialias: params.antialias });
  renderer.setNodesHandler(new WebGLNodesHandler());
  return renderer;
};

const onDomContentsLoaded = async () => {
  const renderer = await createRenderer();
  renderer.setPixelRatio(params.pixelRatio);
  const { scene } = generateScene(renderer);

  const createSources = scenes.get(params.scene);
  if (typeof createSources !== "function") throw new Error(`Unknown scene: ${params.scene}`);
  const sources = createSources();
  const views = {
    ColorableMergedAnalyticEdge: await buildViews(
      sources,
      ColorableMergedAnalyticEdge,
      ColorableMergedAnalyticEdgeNodeMaterial,
    ),
    ColorableMergedEdge: await buildViews(
      sources,
      ColorableMergedEdge,
      ColorableMergedEdgeNodeMaterial,
    ),
  };
  scene.add(...Object.values(views));
  for (const { children } of Object.values(views)) {
    for (const [i, { bodyColor, edgeColor }] of sources.entries()) {
      new ColorSwitcher(children[i] as ColorableMergedView, bodyColor, edgeColor);
    }
  }

  const setting = { edgeClass: "ColorableMergedAnalyticEdge", linewidth: 1, depthOffset: 4 };
  const apply = () => {
    for (const [name, view] of Object.entries(views)) view.visible = name === setting.edgeClass;
    for (const view of views.ColorableMergedAnalyticEdge.children as ColorableMergedView[]) {
      const material = view.edge?.material as unknown as ColorableMergedAnalyticEdgeNodeMaterial;
      material.linewidth = setting.linewidth;
      material.depthOffset = setting.depthOffset;
    }
  };
  apply();

  const gui = new GUI();
  gui.add(setting, "edgeClass", Object.keys(views)).onChange(apply);
  gui.add(setting, "linewidth", 0.25, 8, 0.25).name("linewidth (analytic)").onChange(apply);
  gui.add(setting, "depthOffset", 0, 16, 0.5).name("depthOffset (analytic)").onChange(apply);
  const page = gui.addFolder("Reload the page");
  page.add(params, "scene", [...scenes.keys()]);
  page.add(params, "boxesPerSide", [10, 20, 37]);
  page.add(params, "renderer", ["webgl", "webgpu"]);
  page.add(params, "pixelRatio", [1, 2]);
  page.add(params, "antialias");
  page.onChange(() => {
    location.search = new URLSearchParams(
      Object.entries(params).map(([key, value]) => [key, String(value)]),
    ).toString();
  });
};

window.onload = onDomContentsLoaded;
