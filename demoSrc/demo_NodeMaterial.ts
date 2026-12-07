import GUI from "lil-gui";
import {
  AdditiveBlending,
  type Blending,
  type ColorSpace,
  NormalBlending,
  WebGLRenderer,
} from "three";
import { WebGLNodesHandler } from "three/examples/jsm/tsl/WebGLNodesHandler.js";
import { WebGPURenderer } from "three/webgpu";
import type { ColorableMergedView } from "../src/index.js";
import {
  ColorableMergedBodyNodeMaterial,
  ColorableMergedEdgeNodeMaterial,
} from "../src/webgpu/index.js";
import { ColorSwitcher } from "./ColorSwitcher.js";
import { generateModel } from "./GenarateModel.js";
import { generateScene } from "./GenerateScene.js";

const rendererModes = ["webgpu", "webgpu-force-webgl", "webgl-nodes-handler"] as const;
type RendererMode = (typeof rendererModes)[number];

const getRendererMode = (): RendererMode => {
  const param = new URLSearchParams(location.search).get("renderer");
  return rendererModes.find((mode) => mode === param) ?? "webgpu";
};

const createRenderer = async (mode: RendererMode) => {
  if (mode === "webgl-nodes-handler") {
    const renderer = new WebGLRenderer({ antialias: true });
    renderer.setNodesHandler(new WebGLNodesHandler());
    return { renderer, backend: "WebGLRenderer + WebGLNodesHandler" };
  }
  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: mode === "webgpu-force-webgl",
  });
  await renderer.init();
  const backend = "isWebGLBackend" in renderer.backend ? "WebGLBackend" : "WebGPUBackend";
  return { renderer, backend: `WebGPURenderer (${backend})` };
};

const onDomContentsLoaded = async () => {
  const mode = getRendererMode();
  const { renderer, backend } = await createRenderer(mode);

  const backendInfo = document.createElement("div");
  backendInfo.id = "backend-info";
  backendInfo.innerText = backend;
  document.body.appendChild(backendInfo);

  const { scene } = generateScene(renderer);
  const model: ColorableMergedView = await generateModel(20, {
    bodyMaterialClass: ColorableMergedBodyNodeMaterial,
    edgeMaterialClass: ColorableMergedEdgeNodeMaterial,
  });
  scene.add(model);
  new ColorSwitcher(model);

  const matBody = model.body?.material as ColorableMergedBodyNodeMaterial;
  const matEdge = model.edge?.material as ColorableMergedEdgeNodeMaterial;
  const mats = [matBody, matEdge];

  const gui = new GUI();
  const setting = {
    renderer: mode,
    blending: "normal",
    colorSpace: "srgb" as ColorSpace,
    applyGammaToAlpha: false,
  };
  gui.add(setting, "renderer", rendererModes).onChange((value: RendererMode) => {
    location.search = `?renderer=${value}`;
  });
  gui.add(setting, "blending", ["normal", "additive"]).onChange((value: string) => {
    const blending: Blending = value === "additive" ? AdditiveBlending : NormalBlending;
    mats.forEach((mat) => {
      mat.blending = blending;
      mat.needsUpdate = true;
    });
  });
  gui
    .add(setting, "colorSpace", ["srgb", "srgb-linear", "display-p3", "display-p3-linear"])
    .onChange((value: ColorSpace) => {
      mats.forEach((mat) => {
        mat.colorSpace = value;
        mat.colors.updateUniformsAll();
      });
    });
  gui.add(setting, "applyGammaToAlpha").onChange((value: boolean) => {
    mats.forEach((mat) => {
      mat.applyGammaToAlpha = value;
      mat.colors.updateUniformsAll();
    });
  });
};

window.onload = onDomContentsLoaded;
