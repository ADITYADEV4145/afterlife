# Tirion task 17: finish domain contract review

Correct only `packages/domain/src/index.ts` and `packages/domain/src/index.test.ts`. Preserve existing schema and helper names where practical. Do not modify other packages or root configuration, and do not run tests, typecheck, lint, format, builds, or Git commands.

Address these remaining review findings:

- `trustedChildPath` still wraps the guaranteed `process.execPath` handling in a catch. Remove the catch and include `dirname(process.execPath)` directly; retain `isAbsolute` filtering and deterministic deduplication for supplied binaries.
- `skipReason` is optional even when an external operation has `status: "skipped_with_reason"`. Make the schema reject that status without a non-empty reason and reject a skip reason on other statuses unless explicitly justified.
- `AgentInvocation.outcome` is an arbitrary string. Replace it with a typed Zod discriminated outcome union for initiated/completed/failed/timed_out; keep raw prompt and raw response text forbidden. Include model, execution mode, attempt number, source revision, configuration hash, input/output digests, safe token metadata, failure details, and evidence references as applicable.
- Remove `storagePath` from the public `Artifact` contract. It exposes an arbitrary filesystem path. Use an opaque logical artifact reference or identifier; actual paths belong only inside the storage implementation.
- Add applicable execution context to records that are currently missing it: checkpoint, handoff, experiment plan/attempt, observation, invariant evaluation, and run event should retain the relevant run/project IDs, source revision, configuration hash, execution mode, attempt/order, agent/operation linkage, and evidence references. Do not add run-only fields to `Project` or other records where they are not applicable.
- Make the PATH test restore `process.env.PATH` in a `finally` block and assert that the helper includes `dirname(process.execPath)` plus the exact fixed system-directory list, excludes an injected hostile directory, and deduplicates supplied directories.

Keep schemas strict, versioned, runtime validated, and consistent with the Phase 01 spec. Add focused regression tests for these cases. No raw prompts, private reasoning, credentials, or arbitrary filesystem paths may be exposed by a persisted domain contract. Reread both files before finishing.
