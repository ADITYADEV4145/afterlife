# Tirion task 25: durable worker leases and external-operation journal

After the current storage-core review is complete, extend only `packages/storage/src/index.ts` and its focused test file. Add a new versioned migration; do not rewrite migration 1. Do not run verification commands.

Requirements:

- Add a `worker_leases` table keyed by run, with owner ID, monotonically increasing fencing token, lease expiry, and update timestamp. Acquire/renew/release must be transactional, permit takeover only after expiry, and reject stale owner/fencing-token operations. Make `now` injectable for deterministic tests.
- Persist lease-fencing metadata in worker-visible return values. Two `AfterlifeStore` instances on the same file must prove that only one active lease exists, takeover after expiry increments the token, and stale release/renew fails.
- Add durable external-operation journal methods keyed by `(runId, logicalKey)`, using the existing `ExternalOperation` domain schema and transition function. Add the uniqueness constraint in a migration.
- Starting an external operation must be recorded before any effect. A previously persisted `started` operation is acknowledgment-ambiguous after restart: report it as ambiguous/held for review and never automatically retry it. Completed/failed/interrupted/unknown/reconciled/skipped statuses must use explicit legal transitions; completed operations are never repeated.
- Do not claim exactly-once behavior for arbitrary external effects. Preserve attempt history and correlation metadata. No operation payload may contain raw prompts, credentials, or private reasoning.
- Add deterministic tests for lease exclusion, expiry/takeover/fencing, stale-token rejection, external-operation idempotency, legal/illegal transitions, and the interrupted `started` case.

Keep all other storage contracts and migrations intact. Reread changed files before finishing.
