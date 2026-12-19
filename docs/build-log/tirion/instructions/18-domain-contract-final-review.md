# Tirion task 18: final domain contract corrections

Correct only `packages/domain/src/index.ts` and `packages/domain/src/index.test.ts`. Do not edit other files or run tests, typecheck, lint, format, builds, or Git commands.

Fix the remaining reviewed issues:

1. `Project` currently has `executionMode` and `attemptNumber`, which are run-only concepts. Remove those fields and update its test fixture.
2. `AgentInvocation` has both `status` and a discriminated `outcome`, but the schema accepts contradictory combinations. Enforce that `status` exactly matches `outcome.outcome` and test a mismatch. Remove arbitrary `details` records and the open-ended top-level `failureDetails` record from invocation outcomes so those fields cannot be used to persist prompts or private reasoning. Keep only safe structured fields, digests, token metadata, bounded failure codes/messages, and evidence references.
3. Add `sourceRevision` and validated `configurationHash` to `ExperimentAttempt`.
4. Add optional `agentId` and `operationId` linkage fields to `RunEvent`.
5. For `ExternalOperation`, require a trimmed non-empty `skipReason` only when status is `skipped_with_reason`, and reject any defined `skipReason` for every other status.
6. The ESM test currently uses `require('node:path')`. Replace this with a top-level ESM import and keep the PATH mutation inside `try/finally`.
7. Simplify `trustedChildPath` to include `dirname(process.execPath)` directly (Node guarantees an absolute executable path); retain absolute-path filtering for configured binaries, deterministic deduplication, exact system directories, and no inherited PATH.

Keep all existing contracts, strictness, tested transitions, and the no-arbitrary-filesystem-path rule. Add focused regressions for the removed Project fields and invocation status mismatch. Reread both files before finishing.
