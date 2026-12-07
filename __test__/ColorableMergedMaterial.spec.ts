import { describe, expect, it } from "vitest";
import { ColorableMergedMaterial } from "../src";

describe("ColorableMergedMaterial", () => {
  it("constructor throws when the color map has no color, because the shader needs at least one color", () => {
    expect(() => new ColorableMergedMaterial({}, 0)).toThrow();
  });
});
