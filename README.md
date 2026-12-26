# colorable-merged-model

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg?style=flat)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@masatomakino/colorable-merged-model.svg?style=flat)](https://www.npmjs.com/package/@masatomakino/colorable-merged-model)
[![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github&style=flat)](https://github.com/MasatoMakino/colorable-merged-model)

A TypeScript library for Three.js that provides colorable merged geometries with both mesh bodies and edge lines. This library allows dynamic color changes on individual geometries after they have been merged, which is essential for performance optimization in Three.js applications.

## Features

- Performance Optimization: Merge multiple geometries into single buffers for better rendering performance
- Dynamic Color Control: Change colors of individual geometries even after merging
- Animated Color Transitions: Built-in color animation system with customizable easing functions
- Edge Line Support: Automatic edge line generation with configurable detail levels
- TypeScript Support: Full TypeScript definitions for better development experience

## Demo

[Demo Page](https://masatomakino.github.io/colorable-merged-model/demo/)

## Installation

```bash
npm install @masatomakino/colorable-merged-model
```

## Quick Start

Here's a simple example to get you started:

```typescript
import * as THREE from "three";
import {
  ColorableMergedView,
  ColorableMergedBodyMaterial,
  ColorableMergedEdgeMaterial,
  TweenableColorMap,
} from "@masatomakino/colorable-merged-model";

// Create a Three.js scene
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer();
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

async function createColorableMergedModel() {
  // Create the main view with body and edge options
  const view = new ColorableMergedView({
    bodyOption: { color: [1, 1, 1, 0.2] }, // White with 20% opacity
    edgeOption: { color: [1, 1, 1, 0.8] }, // White with 80% opacity
  });

  // Create color maps for managing colors
  const bodyColors = new TweenableColorMap("colors");
  const edgeColors = new TweenableColorMap("colors");

  // Create some box geometries
  const geometry1 = new THREE.BoxGeometry(1, 1, 1);
  const geometry2 = new THREE.BoxGeometry(1, 1, 1);

  // Position the second box
  geometry2.translate(2, 0, 0);

  // Add geometries with unique IDs
  const id1 = 1;
  const id2 = 2;

  // Add colors for each geometry
  bodyColors.add([1, 0, 0, 0.2], id1); // Red body
  bodyColors.add([0, 1, 0, 0.2], id2); // Green body

  edgeColors.add([1, 0, 0, 0.8], id1); // Red edges
  edgeColors.add([0, 1, 0, 0.8], id2); // Green edges

  // Add geometries to the view
  await view.body?.geometryMerger.add(geometry1, bodyColors, id1);
  await view.body?.geometryMerger.add(geometry2, bodyColors, id2);

  await view.edge?.geometryMerger.add(geometry1, edgeColors, id1);
  await view.edge?.geometryMerger.add(geometry2, edgeColors, id2);

  // Merge all geometries
  await view.merge();

  // Apply materials
  if (view.body) {
    view.body.material = new ColorableMergedBodyMaterial(bodyColors);
  }
  if (view.edge) {
    view.edge.material = new ColorableMergedEdgeMaterial(edgeColors);
  }

  // Add to scene
  scene.add(view);

  // Animate colors (optional)
  setTimeout(() => {
    bodyColors.changeColor([0, 0, 1, 0.2], id1, { duration: 2000 }); // Change to blue
    edgeColors.changeColor([0, 0, 1, 0.8], id1, { duration: 2000 });
  }, 1000);

  return view;
}

// Initialize and render
createColorableMergedModel().then(() => {
  camera.position.z = 5;

  function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
  }
  animate();
});
```

## API Reference

### ColorableMergedView

The main container class that combines body and edge components.

```typescript
const view = new ColorableMergedView({
  bodyOption?: {
    color: [number, number, number, number]; // RGBA values (0-1)
    edgeWorkerPool?: EdgeWorkerPool;
    computeBoundsInWorker?: boolean; // Default: true
  };
  edgeOption?: {
    color: [number, number, number, number]; // RGBA values (0-1)
    edgeDetail?: number; // Default: 7
    useFastEdgesGeometry?: boolean;
    edgeWorkerPool?: EdgeWorkerPool; // Needs useFastEdgesGeometry: true
    computeBoundsInWorker?: boolean; // Default: true
  };
  edgeClass?: ColorableMergedEdgeClass; // Default: ColorableMergedEdge
});
```

**Key Methods:**

- `merge(): Promise<void>` - Merges all added geometries. The edge geometry is set when the promise resolves, so await it before you render or raycast the view. The promise settles after both the body merge and the edge merge settle
- `mergeWithDeferredEdges(): Promise<void>` - Merges the body and the edges, and resolves when both are merged. See [Merging the Body Before the Edges](#merging-the-body-before-the-edges)
- `getGeometryID(name: string): number` - Extracts geometry ID from name (customizable)

**Properties:**

- `body?: ColorableMergedBody` - Mesh body component
- `edge?: ColorableMergedEdge` - Edge line component. When you set `edgeClass`, it is an instance of that class

### TweenableColorMap

Manages colors and animations for geometries.

```typescript
const colorMap = new TweenableColorMap("colors"); // "colors" is the uniform name in shaders

// Add a color for a geometry
colorMap.add([1, 0, 0, 1], geometryId); // Red color

// Change color with animation
colorMap.changeColor([0, 1, 0, 1], geometryId, {
  duration: 1000, // Animation duration in milliseconds
  easing: (t) => t, // Easing function
  now: Date.now(), // Start time
});

// Get color for a geometry
const color = colorMap.get(geometryId);
```

### Materials

#### ColorableMergedBodyMaterial

Material for mesh bodies with shader-based color control.

```typescript
const bodyMaterial = new ColorableMergedBodyMaterial(colorMap, {
  blending?: THREE.Blending;
  side?: THREE.Side;
});
```

#### ColorableMergedEdgeMaterial

Material for edge lines with shader-based color control.

```typescript
const edgeMaterial = new ColorableMergedEdgeMaterial(colorMap);
```

## Advanced Usage

### Creating Multiple Geometries

```typescript
async function createMultipleBoxes() {
  const view = new ColorableMergedView({
    bodyOption: { color: [1, 1, 1, 0.2] },
    edgeOption: { color: [1, 1, 1, 0.8] },
  });

  const bodyColors = new TweenableColorMap("colors");
  const edgeColors = new TweenableColorMap("colors");

  const promises = [];

  // Create a grid of boxes
  for (let x = 0; x < 5; x++) {
    for (let y = 0; y < 5; y++) {
      const geometry = new THREE.BoxGeometry(0.8, 0.8, 0.8);
      geometry.translate(x * 2 - 4, y * 2 - 4, 0);

      const id = x * 5 + y;
      const hue = (id / 25) * 360; // Different hue for each box
      const color = new THREE.Color().setHSL(hue / 360, 0.7, 0.5);

      bodyColors.add([color.r, color.g, color.b, 0.2], id);
      edgeColors.add([color.r, color.g, color.b, 0.8], id);

      promises.push(
        view.body?.geometryMerger.add(geometry, bodyColors, id),
        view.edge?.geometryMerger.add(geometry, edgeColors, id),
      );
    }
  }

  await Promise.all(promises);
  await view.merge();

  // Apply materials
  if (view.body) {
    view.body.material = new ColorableMergedBodyMaterial(bodyColors);
  }
  if (view.edge) {
    view.edge.material = new ColorableMergedEdgeMaterial(edgeColors);
  }

  return view;
}
```

### Merging the Body Before the Edges

To show the body before the edges exist, call `mergeWithDeferredEdges()` instead of `merge()`:

```typescript
const edgesMerged = view.mergeWithDeferredEdges();

// Unless the body computes its bounds in the workers, the body geometry is set here. Apply the materials and show the view.
if (view.body) {
  view.body.material = new ColorableMergedBodyMaterial(bodyColors);
}
if (view.edge) {
  view.edge.material = new ColorableMergedEdgeMaterial(edgeColors);
}
scene.add(view);

await edgesMerged;
```

- `edgeColors` keeps the color changes that you make while the edges are pending. The edge material applies them.
- The edge leaves the view until its geometry is set. An edge without geometry would make raycasting throw.
- The edge returns to the view when the promise resolves, unless no geometry was added to the edge merger. If you add the edge to another parent while it is pending, it stays there.
- If the edge generation fails, the promise rejects and the edge stays out of the view. `merge()` also removes the edge from the view when the generation fails.
- The promise settles after both the body merge and the edge merge settle.
- The edges are generated after the calling task ends. The body is not guaranteed to render before the edges.
- The main thread generates the edges in slices of about 8 ms and yields between the slices, so that frames can render. A slice converts whole geometries: one large geometry blocks the main thread while its edges are generated. To generate the edges of large geometries in workers, see [Generating the Edges in Workers](#generating-the-edges-in-workers).
- While the edges are pending, `view.edge.geometryMerger.add()`, `view.edge.geometryMerger.merge()`, `view.merge()`, and another `mergeWithDeferredEdges()` reject. `view.edge.geometryMerger.isMergePending` is `true` during this time.

### Generating the Edges in Workers

`mergeWithDeferredEdges()` can generate the edges of large geometries in workers that run a WebAssembly module. Create an `EdgeWorkerPool` with the URLs of the worker and the WebAssembly module, and pass it in `edgeOption`:

```typescript
import { ColorableMergedView, EdgeWorkerPool } from "@masatomakino/colorable-merged-model";

const edgeWorkerPool = new EdgeWorkerPool({ workerUrl, wasmUrl });
const view = new ColorableMergedView({
  bodyOption: { color: [1, 1, 1, 0.2] },
  edgeOption: { color: [1, 1, 1, 0.8], useFastEdgesGeometry: true, edgeWorkerPool },
});

// Add the geometries, then:
const edgesMerged = view.mergeWithDeferredEdges();
```

The package exports the worker as `@masatomakino/colorable-merged-model/edgeWorker/edgeWorker.js` and the WebAssembly module as `@masatomakino/colorable-merged-model/edgeWorker/edges.wasm`. Import their URLs in the way that your bundler gives, and pass them as `workerUrl` and `wasmUrl`. For example, with Vite:

```typescript
import workerUrl from "@masatomakino/colorable-merged-model/edgeWorker/edgeWorker.js?worker&url";
import wasmUrl from "@masatomakino/colorable-merged-model/edgeWorker/edges.wasm?url&no-inline";
```

A relative URL resolves against the document, also for `wasmUrl`.

- The pool generates the same edges as `FastEdgesGeometry`, so it needs `useFastEdgesGeometry: true`. Without it, the `ColorableMergedEdge` constructor throws.
- The pool generates the edges of a geometry above 256 triangles with a `Float32Array` position attribute that is not interleaved or normalized, and an index that is a `Uint16Array`, a `Uint32Array`, or absent. The main thread generates the edges of the other geometries.
- `merge()` does not use the pool.
- The pool runs at most `maxWorkers` workers. The default is `min(2, navigator.hardwareConcurrency - 1)`, and at least 1.
- One pool can serve several views. Each worker keeps the largest memory that it has used. Call `edgeWorkerPool.terminate()` when no more merges use the pool. After `terminate()`, the pool rejects every pending and later task.
- When the worker or the WebAssembly module fails to load, the pool rejects every pending and later task, and `mergeWithDeferredEdges()` rejects.
- When the edge generation of `mergeWithDeferredEdges()` fails, its tasks that wait for a worker leave the pool. A task that a worker already runs continues until it ends, and the pool discards its result.
- To stop a task that runs too long, set `taskTimeoutMs` in the options of `EdgeWorkerPool`. The time of a task counts from when the pool posts it or from when the worker has loaded the WebAssembly module, whichever is later. A task that runs longer rejects, and the pool stops its worker. The pool starts a new worker when a task needs one. Without `taskTimeoutMs`, a task can run for any time.

The workers also compute the bounds of the edges, so the first render of the edge does not compute them on the main thread. The edge geometry gets a `boundingBox` equal to that of `computeBoundingBox()`, and a `boundingSphere` with the center of `computeBoundingSphere()`. Three.js draws transparent objects in the order of this center. The radius encloses the spheres of the geometries, so with several geometries it can be larger than that of `computeBoundingSphere()`. To let three.js compute both on the first render, set `computeBoundsInWorker: false` in `edgeOption`.

To merge the body without a long task and compute its bounds in the workers too, pass the pool in `bodyOption`. The body and the edge can share one pool:

```typescript
const view = new ColorableMergedView({
  bodyOption: { color: [1, 1, 1, 0.2], edgeWorkerPool },
  edgeOption: { color: [1, 1, 1, 0.8], useFastEdgesGeometry: true, edgeWorkerPool },
});
```

- The body leaves the view when `mergeWithDeferredEdges()` is called. After the calling task ends, the geometries of the body merge on the main thread in tasks short enough to keep the frames running, also for one large geometry. A worker then computes the bounds. The body geometry is not set when the method returns. The body returns to the view when a worker has computed its bounds. If you add the body to another parent meanwhile, it stays there.
- The merged body geometry has the same index, attributes, and morph attributes as that of `merge()`.
- The body and the edge return to their places among the children of the view, in whichever order they return. With `renderer.sortObjects` set to `false`, the renderer draws the children in this order.
- When the body has no geometries to merge, it stays out of the view, as with `merge()`.
- Until the body geometry merges, `view.body.geometryMerger.add()`, `view.body.geometryMerger.merge()`, `view.merge()`, and another `mergeWithDeferredEdges()` reject. `view.body.geometryMerger.isMergePending` is `true` during this time.
- The body gets a `boundingBox` and a `boundingSphere` equal to those of `computeBoundingBox()` and `computeBoundingSphere()`.
- A bounds task that waits for a worker runs before the edge tasks that wait, and does not wait for the WebAssembly module to load. It does not stop an edge task that a worker already runs, so with a shared pool it can wait for the edge tasks that hold the workers.
- When the body merge fails or the pool rejects the task, `mergeWithDeferredEdges()` rejects and the body stays out of the view without a merged geometry.
- A merged body with morph targets, or with a position attribute that is normalized or not a `Float32Array`, returns to the view without bounds, and three.js computes them on the first render.
- `merge()` does not use the pool. To merge the body in one task before `mergeWithDeferredEdges()` returns and let three.js compute its bounds on the first render, set `computeBoundsInWorker: false` in `bodyOption`.

The first render still uploads the merged geometries to the GPU.

### Custom Geometry ID Extraction

By default, the library expects geometry names to follow the pattern `{prefix}_{category}_{id}`. You can customize this:

```typescript
class CustomColorableMergedView extends ColorableMergedView {
  getGeometryID(name: string): number {
    // Custom logic to extract ID from geometry name
    const match = name.match(/customPattern_(\d+)/);
    return match ? parseInt(match[1]) : 0;
  }
}
```

### Color Animation Events

Each geometry's color is managed by a TweenableColor instance from the [@masatomakino/tweenable-color](https://github.com/MasatoMakino/tweenable-color) module. You can access individual TweenableColor instances to listen to animation events:

```typescript
const colorMap = new TweenableColorMap("colors");
const geometryId = 1;

// Add a color for the geometry
colorMap.add([1, 0, 0, 1], geometryId);

// Get the TweenableColor instance for event handling
const tweenableColor = colorMap.get(geometryId);

// Start the animation
colorMap.changeColor([0, 1, 0, 1], geometryId, { duration: 2000 });
```

For detailed information about available events and event handling, please refer to the [@masatomakino/tweenable-color documentation](https://github.com/MasatoMakino/tweenable-color).

### Geometry Ownership

Each `GeometryMerger` accepts one merge. When `merge()` settles, the merger drops its references to the geometries that were passed to `add()`, so it keeps no duplicate of the merged data.

- Geometries passed to `add()` are handed over to the merger. `BodyGeometryMerger` mutates them in place, so do not reuse them outside the view. You can pass the same geometry to the body and the edge merger of one view.
- `EdgeGeometryMerger` reads the geometries when the merge runs, not when you call `add()`. Keep them unchanged until the merge settles.
- `EdgeGeometryMerger.add()` rejects a geometry without a `position` attribute.
- The merger only drops its own references. Memory that is still reachable from your own code, such as a retained `gltf.scene`, stays allocated.
- The merger does not call `dispose()` on the geometries passed to `add()`. They are not rendered after `merge()`, so disposing them stays your responsibility.
- After `merge()` settles, `add()` and `merge()` reject. An `add()` that you did not await also rejects when `merge()` settles before it ends. A `merge()` without added geometries also counts: it removes the object from its parent. To build another model, create another `ColorableMergedView`.
- A failed `merge()` also settles the merger. The promise rejects and the body or the edge leaves its parent. This happens when the edge generation fails, or when the geometries do not have compatible attributes, morph attributes, and index usage. To retry, create another `ColorableMergedView`.

## Performance Considerations

- Geometry Merging: Always call `view.merge()` or `view.mergeWithDeferredEdges()` after adding all geometries and before applying materials
- Batch Operations: Add multiple geometries in parallel using `Promise.all()` for better performance
- Memory Management: Dispose of geometries after merging if they're no longer needed

## Browser Support

This library supports modern browsers with WebGL support. For WebGPU features, ensure your target browsers support WebGPU.

## License

MIT License - see the [LICENSE](LICENSE) file for details.
