# Tirion task 20: SQLite storage core

Implement only the `@afterlife/storage` package source and focused unit tests. The existing package is a stub at `packages/storage/src/index.ts`; keep its package manifest and workspace configuration unchanged. Use the installed `node:sqlite` `DatabaseSync` API (runtime requirement is Node >=22.18), the installed `@afterlife/domain` contracts, and Node built-ins only. Do not add dependencies or modify other packages/root files. Do not run tests, typecheck, lint, format, builds, or Git commands.

Implement a versioned SQLite migration system and typed `AfterlifeStore` facade:

- Open/create a file-backed database (allow `:memory:` in tests), enable foreign keys, set WAL mode and `synchronous=FULL`, and expose a safe `close()`.
- Apply migrations transactionally and idempotently using a migration ledger.
- Create dedicated tables for all domain record kinds: projects, runs, workflow checkpoints, agent identities/invocations/handoffs, experiment plans/experiments/attempts, observations, invariants/evaluations, failures, repair candidates, quality analyses, verification results, artifacts, external operations, run events, and morning reports.
- Use appropriate foreign keys, CHECK constraints, unique `(run_id, sequence_number)` keys for ordered records, indexes for project/run lookup, and append-only protection for run events. Persist records as validated JSON payloads plus indexed FK/order columns; never persist prompts, private reasoning, credentials, or arbitrary filesystem paths.
- Provide typed save/get/list methods needed by a worker: projects, runs, checkpoints, events, and every remaining domain record. Validate records through their exported Zod schemas before persistence and after deserialization. Ensure SQLite results are converted safely to domain values.
- Add a transaction helper that uses `BEGIN IMMEDIATE`, commits on success, and rolls back then rethrows on failure; do not allow asynchronous callbacks inside a transaction.
- Events are append-only and monotonically ordered per run; duplicate IDs or sequence numbers fail without replacing history. Checkpoints are ordered and `getLatestCheckpoint(runId)` returns the newest durable checkpoint.

Add deterministic unit tests using temporary databases or `:memory:` for migration idempotency/count, `PRAGMA` durability/FK settings, constraints/FKs, typed round trips, strict validation, event ordering/uniqueness/immutability, checkpoint ordering, and transaction rollback. Keep the module usable by later orchestration and worker packages. Read back every changed file before finishing.
