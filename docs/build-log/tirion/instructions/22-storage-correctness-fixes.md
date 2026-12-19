# Tirion task 22: fix SQLite implementation/domain mismatches

Correct only `packages/storage/src/index.ts` and `packages/storage/src/index.test.ts`. Do not edit other packages/configuration and do not run tests, typecheck, lint, format, builds, or Git commands.

Review caught these concrete defects in session 21:

1. `transaction()` invokes the callback before `BEGIN IMMEDIATE`, so it is not transactional. Begin first, invoke the callback inside the protected `try`, reject thenables and roll back, and commit only after a synchronous callback completes. Make the TypeScript signature reject Promise-returning callbacks where possible.
2. `updateRunStatus()` does not call the domain `transitionRunStatus()` helper. Validate legal transitions before updating; add an invalid-transition regression.
3. SQL `CHECK` enums conflict with `@afterlife/domain`: align run statuses, execution modes, agent-invocation statuses, experiment statuses, invariant severities, and external-operation statuses exactly with the exported Zod schemas. Align schema-version checks to version 1. Check all other enums and digests too.
4. `saveWorkflowCheckpoint()` must enforce strictly increasing sequence numbers per run. Its test fixture must contain the current domain-required `stateData` and `completedNodes`, not a `payloadJson` field. Add non-monotonic checkpoint tests.
5. Run-event test fixtures must include required `payload`; keep monotonic checks and append-only triggers.
6. Use `SQLInputValue[]`/safe SQLite value types for bound parameters rather than `unknown[]`; keep table/column identifiers internal and fixed.
7. Remove broad catches that ignore directory creation or WAL failures. `mkdirSync(..., { recursive:true })` already tolerates existing directories; use `journal_mode=memory` for `:memory:` and require WAL for file databases.
8. Preserve insert-only saves, duplicate-ID protection, migration idempotency tests against one reopened file DB, foreign keys/FULL/WAL diagnostics, and run-event append-only triggers.

Do not claim verification was performed. Reread both changed files before finishing.
