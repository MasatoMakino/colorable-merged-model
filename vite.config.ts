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
      // AssemblyScript syntax, such as decorators on functions, does not parse as TypeScript.
      "assembly/**",
    ],
  },
  lint: {
    ignorePatterns: ["assembly/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
