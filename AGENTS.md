# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Development Commands

**IMPORTANT**: All pnpm commands MUST be executed via DevContainer. Do NOT run pnpm, npm, or npx directly on the host.

```bash
# Start DevContainer (if not running)
devcontainer up --workspace-folder .

# Build TypeScript
devcontainer exec --workspace-folder . pnpm run buildTS

# Run tests
devcontainer exec --workspace-folder . pnpm run test

# Run tests with coverage
devcontainer exec --workspace-folder . pnpm run coverage

# Start development server with file watching
devcontainer exec --workspace-folder . pnpm run start:dev

# Build everything (TypeScript, demo)
devcontainer exec --workspace-folder . pnpm run build
```

Each git worktree has its own DevContainer. In a new worktree, run `devcontainer up --workspace-folder .` once before the other commands.

## Testing

To run one test file, run `devcontainer exec --workspace-folder . pnpm exec vp test --run __test__/SpecificTest.spec.ts`.

## Demo Development

The demo source files are in `demoSrc/`.
