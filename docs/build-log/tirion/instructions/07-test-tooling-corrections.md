# Tirion task 07: finish test, lint, typecheck, and format configuration

Correct only the existing root package scripts and tool configs; keep this task small. Do not access another checkout, install dependencies, run tests, change source modules, or rewrite any Tirion result JSON.

- Root `typecheck` must traverse the TypeScript solution references and accurately typecheck every workspace. Do not use `tsc --noEmit` against the empty solution config. Update workspace-local typecheck scripts consistently. Keep build output under each workspace's `dist/`.
- The unit Vitest config must include `tests/unit/**/*.test.ts` and relevant workspace unit tests. Integration config must include `tests/integration/**/*.test.ts` and relevant workspace integration tests. Recovery config must include `tests/recovery/**/*.test.ts` and relevant workspace recovery tests.
- ESLint must use valid Node globals (`globals.node` from the `globals` package or an equivalent valid config) and continue parsing/linting TypeScript with the existing TypeScript parser/plugin. Add `globals` as a dev dependency if needed.
- `format:check` must cover all maintained project files including docs and configuration. Use `prettier --check .` with a `.prettierignore` rule for generated `docs/build-log/tirion/*.json` evidence; do not modify or exclude the tracked Tirion instruction Markdown.
- Keep root scripts and existing strict TypeScript flags intact. Inspect the final config and report exact paths changed.
