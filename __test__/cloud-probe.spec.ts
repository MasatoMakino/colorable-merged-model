import { describe, expect, it } from "vitest";
describe("cloud capability probe", () => {
  it("fails on purpose so that the probe PR cannot pass CI", () => {
    expect(1).toBe(2);
  });
});
