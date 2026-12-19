# Tirion task 02: finish and correct workspace foundation

The first Tirion session stopped after creating only five incomplete configuration files. Review the existing files and complete this foundation without changing the product scope. This is still an empty new project; only use the specification below and the published Future AGI packages.

Required root setup:

- `package.json`: npm workspaces for `packages/*` and `apps/*`, `private: true`, `"type": "module"`, Node `>=22.18.0`, and scripts `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`, `test:integration`, `test:recovery`, `verify`, and `doctor`. Do not reference an uninstalled task runner. `dev` must forward CLI arguments to the future `apps/cli` entrypoint. Verification scripts must cover unit, integration, recovery, and build.
- Use npm `10.8.3` conventions; internal workspace dependency versions must be npm-compatible (for example `"*"`), not the unsupported `workspace:` protocol.
- Declare exact `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` version `1.3.0`; use maintained Zod, TypeScript, Vitest, ESLint, Prettier, and Node type packages. Use Node's `node:sqlite` built-in; do not add a native dependency.
- Workspace manifests for the actual Phase 01 packages/apps: `@afterlife/domain`, `@afterlife/storage`, `@afterlife/integrations`, `@afterlife/agents`, `@afterlife/orchestration`, `@afterlife/worker`, and `@afterlife/cli`. Give each meaningful package metadata and later-ready build/typecheck entrypoints, but do not create source code in this task.
- Strict `tsconfig` must include `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, and `useUnknownInCatchVariables`, with ESM/NodeNext and declarations/source maps.
- A valid Prettier JSON config (not JavaScript inside `.prettierrc`), ESLint flat config, and Vitest config or commands with the requested test scopes.
- `.env.example`: empty values only for Google/Sonar/runtime settings. `.gitignore`: `.env`, `.afterlife/`, `runs/`, `node_modules/`, `dist/`, and local artifacts. Do not ignore `docs/build-log/tirion/*.json`.
- GitHub Actions must use `actions/checkout@v4`, `actions/setup-node@v4`, `npm ci --ignore-scripts`, and installed package scripts; no `npx`, scanner install/run, exclusions, or weakened gates.
- MIT license `Copyright (c) 2026 Aditya Punjani`; `sonar-project.properties` with public keys `sonar.organization=adityadev4145` and `sonar.projectKey=ADITYADEV4145_afterlife`.
- Create concise, honest `README.md`, `STATUS.md`, `docs/BUILD_LOG.md` (table columns: number, Tirion session ID, model, task, files, outcome, tokens/cost, manual follow-up), and docs for architecture, decisions, sponsor integrations, recovery, development, acceptance, and implementation plan. No feature may be described as implemented before it exists.

Do not install dependencies or run network commands. Do not edit the Tirion instructions/results already present. Do not use secrets, touch git configuration, inspect another checkout, or create a commit. Before finishing, inspect every created file for correctness and list the paths changed.
