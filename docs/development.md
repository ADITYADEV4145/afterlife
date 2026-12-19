# Development Workflow (Phase 01)

This document describes the intended development, build, and test workflows for the repository.

## Node Version

- **Requirement**: Node.js `>=22.18.0`

## Package Management & Workspace Workflow

- **Package Manager**: npm (workspace-enabled repository)
- **Dependency Installation**: Use `npm ci --ignore-scripts`; the storage driver is Node.js `node:sqlite`, not a native npm binding.

## Intended Scripts

The root `package.json` currently defines these scripts:

- `npm run build`: Compile and build the project packages.
- `npm run typecheck`: Verify TypeScript type definitions across the workspace.
- `npm run lint`: Run ESLint across the repository.
- `npm run format:check`: Check formatting with Prettier.
- `npm test`: Run the unit-test Vitest configuration.
- `npm run test:integration`: Run the integration-test configuration.
- `npm run test:recovery`: Run the recovery-test configuration.
- `npm run verify`: Run lint, formatting, typecheck, all test configurations, and build.
- `npm run doctor`: Invoke the CLI doctor command.

_Status_: The Phase 01 implementation and scripts are present. Check `STATUS.md` and `docs/acceptance.md` for the actual verification state.
