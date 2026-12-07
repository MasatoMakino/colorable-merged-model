import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: [
      // The DevContainer mounts these paths read-only.
      ".devcontainer/**",
      ".github/**",
      ".claude/**",
      ".vscode/**",
      "CLAUDE.md",
      "AGENTS.md",
    ],
  },
  lint: {
    // webgpu/ is an experiment kept for future WebGPU support. Its types do not
    // match the installed three, and nothing builds or tests it.
    ignorePatterns: ["webgpu/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
