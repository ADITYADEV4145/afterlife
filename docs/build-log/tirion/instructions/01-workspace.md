# Tirion task 01: Phase 01 workspace foundation

This is an empty, newly created hackathon repository. Build only from this specification and the checked Omega 1.3.0 public APIs/cookbook in `/home/ubuntu/research/omega`; do not read or copy any other checkout. The official window is December 17–23, 2026.

Create the root workspace foundation for AFTERLIFE:

- npm workspaces, Node.js `>=22.18`, strict TypeScript ESM, Zod, ESLint, Prettier, Vitest, and one lockfile.
- Root scripts: `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`, `test:integration`, `test:recovery`, `verify`, and `doctor`.
- CI on GitHub Actions with major-version-pinned actions and `npm ci --ignore-scripts`; do not use `npx`. Do not add scanner or quality-gate bypasses.
- Runtime dependency versions for `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` must be exactly `1.3.0`. Use Node's maintained `node:sqlite` API instead of native SQLite dependencies unless verified package APIs make that impossible.
- `.env.example` must contain only empty values. `.gitignore` must exclude `.env`, `.afterlife/`, `runs/`, `node_modules/`, `dist/`, and local Tirion result/session files where appropriate.
- MIT `LICENSE` with `Copyright (c) 2026 Aditya Punjani`.
- `sonar-project.properties` with `sonar.organization=adityadev4145` and `sonar.projectKey=ADITYADEV4145_afterlife`.
- Concise honest `README.md`, `STATUS.md`, and the Phase 01 documentation skeleton: architecture, decisions, sponsor integrations, recovery, development, acceptance, and implementation plan. The implementation plan should be compact and reflect this order: verify APIs; domain/storage; sponsor adapters/agents; Omega workflow/worker/CLI; deterministic and SIGKILL recovery tests; verification and evidence.
- Workspace package manifests may be created as scaffolding, but avoid source code in this task; each package will be implemented in a later Tirion session. Use npm-compatible internal workspace versions, not `workspace:` protocol.

Do not create any secret value or copy one from the environment. Do not touch git configuration, make a commit, use another coding agent, or access the old repository. Keep files focused, use no placeholder claims of completed functionality, and report every file created and any issue that prevents the requested foundation.
