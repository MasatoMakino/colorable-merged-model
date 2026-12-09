import {
  type Box3,
  BufferGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  type Sphere,
  TorusKnotGeometry,
} from "three";
import { FastEdgesGeometry } from "../src/index.js";
import { createEdgeWorkerPool, wasmUrl, workerUrl } from "./edgeWorkerPool.js";
import { generateScene } from "./GenerateScene.js";

// Checks that the worker and the WASM module, as Vite emits them, load and give the output of FastEdgesGeometry.

const { scene } = generateScene();
const status = document.createElement("pre");
document.body.appendChild(status);
const lines: string[] = [];
const log = (line: string) => {
  lines.push(line);
  status.textContent = lines.join("\n");
};

const isBitIdentical = (a: Float32Array, b: Float32Array) => {
  if (a.length !== b.length) return false;
  const aBits = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const bBits = new Uint32Array(b.buffer, b.byteOffset, b.length);
  return aBits.every((bits, i) => bits === bBits[i]);
};

const run = async () => {
  log(`worker URL: ${new URL(workerUrl, location.href).href}`);
  log(`WASM URL:   ${new URL(wasmUrl, location.href).href}`);

  const response = await fetch(wasmUrl);
  const bytes = await response.arrayBuffer();
  log(
    `WASM fetch: HTTP ${response.status}, ${response.headers.get("content-type")}, ${bytes.byteLength} bytes, valid module: ${WebAssembly.validate(bytes)}`,
  );

  const pool = createEdgeWorkerPool();
  const geometry = new TorusKnotGeometry(3, 1, 400, 64);
  const thresholdAngle = 7;
  const index = geometry.getIndex()?.array;
  const position = geometry.getAttribute("position").array;
  if (
    !(position instanceof Float32Array) ||
    !(index instanceof Uint16Array || index instanceof Uint32Array)
  ) {
    throw new Error("unexpected attribute arrays of TorusKnotGeometry");
  }

  const start = performance.now();
  const fromPool = await pool.generate(position, index, { thresholdAngle, computeBounds: true });
  log(
    `EdgeWorkerPool.generate(): ${(performance.now() - start).toFixed(1)} ms, ${fromPool.position.length / 6} segments`,
  );
  pool.terminate();

  const fastEdges = new FastEdgesGeometry(geometry, thresholdAngle);
  const fromMainThread = fastEdges.getAttribute("position").array as Float32Array;
  log(`bit-identical to FastEdgesGeometry: ${isBitIdentical(fromPool.position, fromMainThread)}`);
  fastEdges.computeBoundingBox();
  fastEdges.computeBoundingSphere();
  const sameBox = fromPool.boundingBox?.equals(fastEdges.boundingBox as Box3) === true;
  const sameSphere = fromPool.boundingSphere?.equals(fastEdges.boundingSphere as Sphere) === true;
  log(`bounds equal to those of three.js: box ${sameBox}, sphere ${sameSphere}`);

  const edges = new BufferGeometry();
  edges.setAttribute("position", new Float32BufferAttribute(fromPool.position, 3));
  scene.add(new LineSegments(edges, new LineBasicMaterial({ color: 0x00ff88 })));
};

run().catch((error: unknown) => {
  log(`failed: ${String(error)}`);
  throw error;
});
