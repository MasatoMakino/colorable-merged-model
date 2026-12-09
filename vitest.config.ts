import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    name: "jsdomTest",
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        resources: "usable",
      },
    },
    include: ["__test__/**/*.{test,spec}.?(c|m)[jt]s?(x)"],
    globalSetup: ["__test__/globalSetup.ts"],
    coverage: {
      provider: "istanbul",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
    },
  },
});
