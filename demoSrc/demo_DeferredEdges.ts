import GUI from "lil-gui";
import { BoxGeometry, type Material } from "three";
import {
  ColorableMergedBodyMaterial,
  ColorableMergedEdgeMaterial,
  ColorableMergedView,
  TweenableColorMap,
} from "../src/index.js";
import { FrameMonitor, formatFrameStats } from "./FrameMonitor.js";
import { generateScene } from "./GenerateScene.js";

type Color = [number, number, number, number];

const setting = {
  count: 20,
  useFastEdgesGeometry: false,
  mergeWithDeferredEdges: () => void rebuild("deferred"),
  merge: () => void rebuild("merge"),
};

const { scene } = generateScene();
const status = document.createElement("pre");
document.body.appendChild(status);
// The rotation makes a blocked frame visible as a jump.
const monitor = new FrameMonitor();
monitor.onFrame = (intervalMs) => {
  scene.rotation.y += intervalMs * 0.0002;
};

let current:
  | { view: ColorableMergedView; bodyColors: TweenableColorMap; edgeColors: TweenableColorMap }
  | undefined;
let building = false;

const addBoxes = async (
  view: ColorableMergedView,
  bodyColors: TweenableColorMap,
  edgeColors: TweenableColorMap,
) => {
  const n = setting.count;
  const size = 0.1;
  const position = (i: number) => (i - n / 2) * size * 3;
  const promises: Promise<void>[] = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      for (let z = 0; z < n; z++) {
        const id = x < n / 2 ? 1 : -1;
        const geometry = new BoxGeometry(size, size, size).translate(
          position(x),
          position(y),
          position(z),
        );
        bodyColors.add([1, 1, 1, 0.2], id);
        edgeColors.add([1, 1, 1, 0.8], id);
        promises.push(
          (async () => {
            await view.body?.geometryMerger.add(geometry, bodyColors, id);
            await view.edge?.geometryMerger.add(geometry, edgeColors, id);
          })(),
        );
      }
    }
  }
  await Promise.all(promises);
};

const disposeCurrent = () => {
  if (current == null) return;
  const { view } = current;
  scene.remove(view);
  for (const object of [view.body, view.edge]) {
    object?.geometry.dispose();
    (object?.material as Material | undefined)?.dispose();
  }
  current = undefined;
};

const rebuild = async (method: "deferred" | "merge") => {
  if (building) return;
  building = true;
  try {
    await build(method);
  } catch (error) {
    status.textContent += `\nfailed: ${String(error)}`;
    throw error;
  } finally {
    building = false;
  }
};

const build = async (method: "deferred" | "merge") => {
  disposeCurrent();

  const view = new ColorableMergedView({
    bodyOption: { color: [1, 1, 1, 0.2] },
    edgeOption: {
      color: [1, 1, 1, 0.8],
      useFastEdgesGeometry: setting.useFastEdgesGeometry,
    },
  });
  const bodyColors = new TweenableColorMap("colors");
  const edgeColors = new TweenableColorMap("colors");
  await addBoxes(view, bodyColors, edgeColors);

  const lines = [method === "deferred" ? "mergeWithDeferredEdges()" : "merge()"];
  status.textContent = lines.join("\n");
  const start = performance.now();
  const showView = () => {
    if (view.body) view.body.material = new ColorableMergedBodyMaterial(bodyColors);
    if (view.edge) view.edge.material = new ColorableMergedEdgeMaterial(edgeColors);
    scene.add(view);
    current = { view, bodyColors, edgeColors };
  };

  if (method === "deferred") {
    // The body geometry is set when the call returns, so the view can be shown before the edges exist.
    const edgesMerged = view.mergeWithDeferredEdges();
    lines.push(`body merged in the call: ${(performance.now() - start).toFixed(1)} ms`);
    showView();
    status.textContent = lines.join("\n");
    // The record starts after the synchronous body merge: it shows the frames while the edges are generated.
    monitor.start();
    await edgesMerged;
    lines.push(`edges merged: ${(performance.now() - start).toFixed(1)} ms`);
    lines.push(`while the edges were generated: ${formatFrameStats(monitor.stop())}`);
  } else {
    monitor.start();
    await view.merge();
    const stats = monitor.stop();
    showView();
    lines.push(`body and edges merged: ${(performance.now() - start).toFixed(1)} ms`);
    lines.push(`during merge(): ${formatFrameStats(stats)}`);
  }
  status.textContent = lines.join("\n");
};

// Colors keep changing while the edges are pending; the edge material applies them when the edges appear.
let isOn = true;
setInterval(() => {
  if (current == null) return;
  isOn = !isOn;
  const pick = (on: Color, off: Color) => (isOn ? on : off);
  const { bodyColors, edgeColors } = current;
  bodyColors.changeColor(pick([1, 1, 1, 0.2], [1, 0, 0, 0.2]), 1);
  bodyColors.changeColor(pick([1, 1, 1, 0.2], [0, 1, 0, 0.2]), -1);
  edgeColors.changeColor(pick([1, 1, 1, 0.8], [1, 0, 0, 0.8]), 1);
  edgeColors.changeColor(pick([1, 1, 1, 0.8], [0, 1, 0, 0.8]), -1);
}, 1500);

const gui = new GUI();
gui.add(setting, "count", 2, 40, 1).name("boxes per axis");
gui.add(setting, "useFastEdgesGeometry");
gui.add(setting, "mergeWithDeferredEdges").name("rebuild with mergeWithDeferredEdges()");
gui.add(setting, "merge").name("rebuild with merge()");

void rebuild("deferred");
