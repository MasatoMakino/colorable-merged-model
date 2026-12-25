import type {
  ColorableMergedBodyMaterial,
  ColorableMergedEdgeMaterial,
  ColorableMergedView,
} from "../src/index.js";

type RGBA = [number, number, number, number];

/** Keeps the brightness of the base color, so that edges stay visible on an opaque body. */
const tint = (base: RGBA, hue: "red" | "green"): RGBA => {
  const level = Math.max(base[0], base[1], base[2]);
  return hue === "red" ? [level, 0, 0, base[3]] : [0, level, 0, base[3]];
};

/** Changes the colors of the IDs 1 and -1 at an interval. */
export class ColorSwitcher {
  private isOn: boolean = true;

  constructor(
    private model: ColorableMergedView,
    private bodyColor: RGBA = [1, 1, 1, 0.2],
    private edgeColor: RGBA = [1, 1, 1, 0.8],
  ) {
    setInterval(this.switchColor, 3000);
    this.switchColor();
  }

  private switchColor = () => {
    this.isOn = !this.isOn;

    const { bodyColor, edgeColor } = this;

    const bodyMaterial = this.model.body?.material as ColorableMergedBodyMaterial;
    bodyMaterial.colors.changeColor(this.isOn ? bodyColor : tint(bodyColor, "red"), 1);
    bodyMaterial.colors.changeColor(this.isOn ? bodyColor : tint(bodyColor, "green"), -1);

    const edgeMaterial = this.model.edge?.material as ColorableMergedEdgeMaterial;
    edgeMaterial.colors.changeColor(this.isOn ? edgeColor : tint(edgeColor, "red"), 1);
    edgeMaterial.colors.changeColor(this.isOn ? edgeColor : tint(edgeColor, "green"), -1);
  };
}
