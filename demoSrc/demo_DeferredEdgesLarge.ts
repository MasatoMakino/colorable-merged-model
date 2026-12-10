import GUI from "lil-gui";
import { BoxGeometry, type BufferGeometry, type Material } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  ColorableMergedBodyMaterial,
  ColorableMergedEdgeMaterial,
  ColorableMergedView,
  TweenableColorMap,
} from "../src/index.js";
import { createEdgeWorkerPool } from "./edgeWorkerPool.js";
import { FrameMonitor, formatFrameStats } from "./FrameMonitor.js";
import { generateScene } from "./GenerateScene.js";

type Color = [number, number, number, number];

const setting = {
  geometries: 4,
  boxesPerAxis: 20,
  useEdgeWorkerPool: true,
  computeBoundsInWorker: true,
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
// One pool serves every rebuild: a terminated pool rejects later tasks.
const pool = createEdgeWorkerPool();

/**
 * One geometry of many boxes: every box contributes its 12 edges, so the
 * generation has a large output as well as a large input.
 */
const clusterCache = new Map<number, BufferGeometry>();
const createCluster = (n: number): BufferGeometry => {
  const cached = clusterCache.get(n);
  if (cached) return cached;
  const spacing = 2 / n;
  const boxes: BufferGeometry[] = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      for (let z = 0; z < n; z++) {
        const size = spacing * 0.6;
        boxes.push(
          new BoxGeometry(size, size, size).translate(
            (x - n / 2) * spacing,
            (y - n / 2) * spacing,
            (z - n / 2) * spacing,
          ),
        );
      }
    }
  }
  const cluster = mergeGeometries(boxes);
  for (const box of boxes) box.dispose();
  clusterCache.set(n, cluster);
  return cluster;
};

const clusterColors: Color[] = [
  [1, 0.3, 0.3, 1],
  [0.3, 1, 0.3, 1],
  [0.3, 0.5, 1, 1],
  [1, 1, 0.3, 1],
  [1, 0.3, 1, 1],
  [0.3, 1, 1, 1],
];

let current: ColorableMergedView | undefined;
let building = false;

const disposeCurrent = () => {
  if (current == null) return;
  scene.remove(current);
  for (const object of [current.body, current.edge]) {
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
  status.textContent = "creating the geometries...";
  // Lets the status render before the geometries block the main thread.
  await new Promise((resolve) => requestAnimationFrame(resolve));

  const view = new ColorableMergedView({
    bodyOption: {
      color: [1, 1, 1, 0.15],
      edgeWorkerPool: setting.useEdgeWorkerPool ? pool : undefined,
      computeBoundsInWorker: setting.computeBoundsInWorker,
    },
    edgeOption: {
      color: [1, 1, 1, 0.8],
      useFastEdgesGeometry: true,
      edgeWorkerPool: setting.useEdgeWorkerPool ? pool : undefined,
      computeBoundsInWorker: setting.computeBoundsInWorker,
    },
  });
  const bodyColors = new TweenableColorMap("colors");
  const edgeColors = new TweenableColorMap("colors");
  const cluster = createCluster(setting.boxesPerAxis);
  const triangles = (cluster.getIndex()?.count ?? 0) / 3;
  for (let i = 0; i < setting.geometries; i++) {
    const angle = (2 * Math.PI * i) / setting.geometries;
    const geometry = cluster
      .clone()
      .rotateZ(angle)
      .translate(Math.cos(angle) * 2.2, Math.sin(angle) * 2.2, 0);
    const color = clusterColors[i % clusterColors.length];
    bodyColors.add([color[0], color[1], color[2], 0.15], i);
    edgeColors.add(color, i);
    await view.body?.geometryMerger.add(geometry, bodyColors, i);
    await view.edge?.geometryMerger.add(geometry, edgeColors, i);
  }

  const lines = [
    `${method === "deferred" ? "mergeWithDeferredEdges()" : "merge()"}, ${setting.useEdgeWorkerPool ? `EdgeWorkerPool (${pool.maxWorkers} workers), computeBoundsInWorker: ${setting.computeBoundsInWorker}` : "main thread only"}`,
    `${setting.geometries} geometries of ${triangles.toLocaleString()} triangles`,
  ];
  status.textContent = lines.join("\n");
  const start = performance.now();
  const showView = () => {
    if (view.body) view.body.material = new ColorableMergedBodyMaterial(bodyColors);
    if (view.edge) view.edge.material = new ColorableMergedEdgeMaterial(edgeColors);
    scene.add(view);
    current = view;
  };

  if (method === "deferred") {
    const edgesMerged = view.mergeWithDeferredEdges();
    lines.push(`mergeWithDeferredEdges() returned: ${(performance.now() - start).toFixed(1)} ms`);
    showView();
    status.textContent = lines.join("\n");
    // The record starts after the call: it shows the frames while the deferred work runs.
    monitor.start();
    await edgesMerged;
    lines.push(`edges merged: ${(performance.now() - start).toFixed(1)} ms`);
    lines.push(`after the call until the edges merged: ${formatFrameStats(monitor.stop())}`);
  } else {
    monitor.start();
    await view.merge();
    const stats = monitor.stop();
    showView();
    lines.push(`body and edges merged: ${(performance.now() - start).toFixed(1)} ms`);
    lines.push(`during merge(): ${formatFrameStats(stats)}`);
  }
  const segments = (view.edge?.geometry.getAttribute("position")?.count ?? 0) / 2;
  lines.push(
    `edge segments: ${segments.toLocaleString()}, body visible: ${view.body?.parent === view}, edge visible: ${view.edge?.parent === view}`,
  );
  status.textContent = lines.join("\n");
};

const gui = new GUI();
gui.add(setting, "geometries", 1, 6, 1);
gui.add(setting, "boxesPerAxis", 10, 40, 1).name("boxes per axis in a geometry");
gui.add(setting, "useEdgeWorkerPool");
gui.add(setting, "computeBoundsInWorker");
gui.add(setting, "mergeWithDeferredEdges").name("rebuild with mergeWithDeferredEdges()");
gui.add(setting, "merge").name("rebuild with merge()");

void rebuild("deferred");
