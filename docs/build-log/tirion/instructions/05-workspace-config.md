# Tirion task 05: strict workspace configuration and package manifests

Complete only the Phase 01 npm/TypeScript workspace foundation. The current checkout is a clean new repository; do not inspect or use another checkout. The existing partial root files must be reviewed and corrected. Keep this module small: do not create product source code, CI, README, LICENSE, or other docs in this task.

## Workspace

- Root `package.json` is private ESM, Node `>=22.18.0`, npm `10.8.3`, with workspaces `packages/*` and `apps/*`.
- Create only the seven real Phase 01 workspaces: `@afterlife/domain`, `@afterlife/storage`, `@afterlife/integrations`, `@afterlife/agents`, `@afterlife/orchestration`, `@afterlife/worker`, and `@afterlife/cli`.
- Use official `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` version `1.3.0`, Zod, TypeScript, Vitest, ESLint, Prettier, and required type packages. Do not add `better-sqlite3` or another native SQLite package; storage will use `node:sqlite`.
- Internal workspace dependencies must use npm-compatible versions such as `"*"`, not `workspace:`. Give each package meaningful `exports`, `types`, and package-local build/typecheck scripts where appropriate. Do not create empty source files; implementation comes in later Tirion module tasks.
- The CLI dev script must forward all arguments to the future CLI source entrypoint (use `tsx` and declare it if needed). `doctor` must invoke the real CLI doctor command, never print a placeholder success.

## Scripts and tooling

Root scripts: `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`, `test:integration`, `test:recovery`, `verify`, and `doctor`. `verify` must cover lint, formatting, typecheck, build, and all three test scopes. Use installed tools directly; do not call `npx`.

Use strict TypeScript ESM/NodeNext and include all of these compiler options: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, and `useUnknownInCatchVariables`. Add ESLint flat config with TypeScript parsing/rules rather than applying JavaScript-only rules to TypeScript. Make Vitest configurations include `tests/unit`, `tests/integration`, and `tests/recovery` respectively, in addition to sensible workspace tests. Prettier check must cover project files, including docs/config when added later.

Update the empty-value `.env.example` with the Phase 01 Google/Sonar/runtime variable names and default model `google/gemini-3.5-flash-lite`. Ensure `.gitignore` covers `.env`, `.afterlife/`, `runs/`, `node_modules/`, and `dist/`, while leaving build-log result JSON tracked.

Do not install dependencies or run tests. Do not touch secrets or `.git/config`, and do not commit. Before finishing, review each changed config/manifest for internal consistency and list the changed paths.
