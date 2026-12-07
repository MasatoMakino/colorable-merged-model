import { BoxGeometry, PlaneGeometry } from "three";
import { describe, expect, test } from "vite-plus/test";
import { readGeometryCount } from "../src/index.js";

describe("MergedModelUtil", () => {
  test("readGeometryCount() returns the vertex count of the position attribute of a plane", () => {
    const geometry = new PlaneGeometry(1, 1, 1, 1);
    expect(readGeometryCount(geometry)).toBe(4);
  });
  test("readGeometryCount() returns the vertex count of the position attribute of a box", () => {
    const geometry = new BoxGeometry(1, 1, 1, 1, 1, 1);
    expect(readGeometryCount(geometry)).toBe(24);
  });
});
