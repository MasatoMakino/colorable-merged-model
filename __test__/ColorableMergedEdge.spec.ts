import { describe } from "vite-plus/test";
import { ColorableMergedEdge } from "../src";
import { testColorableMergedObjects } from "./ColorableMergedObjects";

describe("ColorableMergedEdge", () => {
  testColorableMergedObjects(
    () => new ColorableMergedEdge({ color: [1, 1, 1, 1] }),
    "ColorableMergedEdge (default)",
  );

  testColorableMergedObjects(
    () => new ColorableMergedEdge({ color: [1, 1, 1, 1], useFastEdgesGeometry: true }),
    "ColorableMergedEdge (FastEdgesGeometry)",
  );
});
