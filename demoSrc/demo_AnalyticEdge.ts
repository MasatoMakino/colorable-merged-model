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
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { WebGPURenderer } from "three/webgpu";
import {
  ColorableMergedEdge,
  type ColorableMergedEdgeClass,
  ColorableMergedView,
  EdgeWorkerPool,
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
import { wasmUrl, workerUrl } from "./edgeWorkerPool.js";
import { FrameMonitor, formatFrameStats } from "./FrameMonitor.js";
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
  merge: query.get("merge") ?? "merge",
};
const mergeModes = ["merge", "deferred", "deferredInWorkers"];

/** Blocks that share a face have different IDs. */
const blockIds: ColorId[] = [-1, 1, 1, -1, 1, -1, -1, 1];

/** Boxes in 8 blocks. */
const createBoxes = (n: number): { block: number; box: BufferGeometry }[] => {
  const size = 0.1;
  const position = (i: number) => (i - n / 2) * size * 3;
  const half = (i: number) => (i < n / 2 ? 0 : 1);
  const boxes: { block: number; box: BufferGeometry }[] = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      for (let z = 0; z < n; z++) {
        const box = new BoxGeometry(size, size, size);
        boxes.push({
          block: half(x) * 4 + half(y) * 2 + half(z),
          box: box.translate(position(x), position(y), position(z)),
        });
      }
    }
  }
  return boxes;
};

const createSeparateBoxes = (): ViewSource["geometries"] =>
  createBoxes(params.boxesPerSide).map(({ block, box }) => [blockIds[block], box]);

/** One geometry per block. EdgeWorkerPool takes only geometries above 256 triangles. */
const createMergedBlocks = (): ViewSource["geometries"] => {
  const boxes = createBoxes(params.boxesPerSide);
  return blockIds.map((id, i) => [
    id,
    mergeGeometries(boxes.filter(({ block }) => block === i).map(({ box }) => box)),
  ]);
};

const scenes = new Map<string, () => ViewSource[]>([
  [
    "boxes",
    () => [
      {
        geometries: createSeparateBoxes(),
        bodyColor: [1, 1, 1, 0.2],
        edgeColor: [1, 1, 1, 0.8],
      },
    ],
  ],
  [
    "mergedBlocks",
    () => [
      {
        geometries: createMergedBlocks(),
        bodyColor: [1, 1, 1, 0.2],
        edgeColor: [1, 1, 1, 0.8],
      },
    ],
  ],
  [
    "additiveBoxes",
    () => [
      {
        geometries: createSeparateBoxes(),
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

/** The steps of a deferred merge, with their times since the call. */
class MergeLog {
  private readonly element = document.createElement("pre");
  private start = 0;

  constructor() {
    document.body.appendChild(this.element);
  }

  begin(title: string): void {
    this.element.textContent += `${title}\n`;
    this.start = performance.now();
  }

  add(step: string): void {
    const ms = (performance.now() - this.start).toFixed(1).padStart(8);
    this.element.textContent += `${ms} ms  ${step}\n`;
  }
}

class LoggedEdgeWorkerPool extends EdgeWorkerPool {
  constructor(private readonly log: MergeLog) {
    super({ workerUrl, wasmUrl });
  }

  override async generate(...args: Parameters<EdgeWorkerPool["generate"]>) {
    const result = await super.generate(...args);
    this.log.add(
      `a worker returned ${(result.position.length / 6).toLocaleString()} edge segments`,
    );
    return result;
  }
}

interface MergeRunner {
  pool?: EdgeWorkerPool;
  /** Calls `show` when the view can be in the scene. */
  run: (view: ColorableMergedView<IColorableMergedEdge>, show: () => void) => Promise<void>;
}

const createMergeRunner = (): MergeRunner => {
  if (!mergeModes.includes(params.merge)) throw new Error(`Unknown merge: ${params.merge}`);
  if (params.merge === "merge") {
    return {
      run: async (view, show) => {
        await view.merge();
        show();
      },
    };
  }
  const log = new MergeLog();
  const monitor = new FrameMonitor();
  const pool = params.merge === "deferredInWorkers" ? new LoggedEdgeWorkerPool(log) : undefined;
  const run: MergeRunner["run"] = async (view, show) => {
    log.begin(
      `${view.edge?.constructor.name}, ${pool ? `${pool.maxWorkers} workers` : "main thread only"}`,
    );
    view.body?.addEventListener("added", () => log.add("the body returned to the view"));
    view.edge?.addEventListener("added", () => log.add("the edge returned to the view"));
    const merged = view.mergeWithDeferredEdges();
    log.add("mergeWithDeferredEdges() returned");
    show();
    monitor.start();
    await merged;
    log.add(formatFrameStats(monitor.stop()));
  };
  return { pool, run };
};

const buildViews = async <Edge extends IColorableMergedEdge>(
  root: Group,
  sources: ViewSource[],
  edgeClass: ColorableMergedEdgeClass<Edge>,
  edgeMaterialClass: new (colors: TweenableColorMap) => Material,
  { pool, run }: MergeRunner,
): Promise<void> => {
  for (const { geometries, bodyColor, edgeColor, additive } of sources) {
    const view = new ColorableMergedView({
      bodyOption: { color: bodyColor, edgeWorkerPool: pool },
      edgeOption: { color: edgeColor, useFastEdgesGeometry: true, edgeWorkerPool: pool },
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
    if (view.body) {
      view.body.material = new ColorableMergedBodyNodeMaterial(bodyColors, {
        side: additive ? DoubleSide : FrontSide,
        blending: additive ? AdditiveBlending : NormalBlending,
      });
    }
    if (view.edge) view.edge.material = new edgeMaterialClass(edgeColors);
    await run(view, () => root.add(view));
  }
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
  const views = { ColorableMergedAnalyticEdge: new Group(), ColorableMergedEdge: new Group() };
  scene.add(...Object.values(views));
  views.ColorableMergedEdge.visible = false;
  const runner = createMergeRunner();
  await buildViews(
    views.ColorableMergedAnalyticEdge,
    sources,
    ColorableMergedAnalyticEdge,
    ColorableMergedAnalyticEdgeNodeMaterial,
    runner,
  );
  await buildViews(
    views.ColorableMergedEdge,
    sources,
    ColorableMergedEdge,
    ColorableMergedEdgeNodeMaterial,
    runner,
  );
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
  page.add(params, "merge", mergeModes);
  page.onChange(() => {
    location.search = new URLSearchParams(
      Object.entries(params).map(([key, value]) => [key, String(value)]),
    ).toString();
  });
};

window.onload = onDomContentsLoaded;
