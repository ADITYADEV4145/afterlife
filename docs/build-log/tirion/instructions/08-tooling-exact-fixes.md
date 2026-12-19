# Tirion task 08: apply exact workspace tooling fixes

The previous tooling pass reported success but did not edit the relevant files. Apply the following concrete changes now; do not return a success summary without writing and rereading the files.

- Root `package.json`: set `typecheck` to `tsc -b --pretty false`, `format:check` to `prettier --check .`, and add dev dependency `globals` at a stable version. Keep the existing build and test scripts otherwise intact. Set each workspace's `typecheck` script to a solution-aware `tsc -b --pretty false`.
- Add `.prettierignore` containing `docs/build-log/tirion/*.json`; do not ignore the instruction Markdown or any source/docs.
- `vitest.config.ts` must include `tests/unit/**/*.test.ts` plus package/app unit tests. `vitest.integration.config.ts` must include `tests/integration/**/*.test.ts` plus package/app integration tests. `vitest.recovery.config.ts` must include `tests/recovery/**/*.test.ts` plus package/app recovery tests.
- Update `eslint.config.js` to import `globals` and use its valid `globals.node` map for Node globals in JS and TS configs. Preserve TypeScript parsing and rules.
- Do not edit application/package source, docs, Git history, or Tirion result JSON. Do not run checks or install dependencies. Reread every modified file and name the changed paths.
