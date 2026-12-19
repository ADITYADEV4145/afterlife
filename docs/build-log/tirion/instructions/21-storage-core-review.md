# Tirion task 21: correct SQLite core review findings

Review and correct only `packages/storage/src/index.ts` and `packages/storage/src/index.test.ts`. Do not modify package/root configuration or other packages. Do not run tests, typecheck, lint, format, builds, or Git commands.

The first storage implementation has these concrete correctness gaps:

1. The tests call `new AfterlifeStore(':memory:')`, but the constructor accepts only `{ dbPath }`. Support both a path string and options object, create parent directories for file-backed databases, and preserve `:memory:` support.
2. Do not catch and ignore WAL setup errors. Set `foreign_keys=ON`, `synchronous=FULL`, and WAL for file-backed databases; in-memory SQLite may legitimately report `journal_mode=memory`. Expose read-only database settings (same connection) for deterministic tests of actual foreign key, synchronous, and journal modes.
3. `INSERT OR REPLACE` deletes/replaces existing rows and can cascade-delete dependent evidence. Change ordinary record saves to insert-only, with a clear duplicate-ID error. Provide an explicit run-status update method using the domain transition function rather than implicit replacement.
4. Event/checkpoint uniqueness does not enforce monotonic insertion order. Reject sequence numbers that are not strictly greater than the last persisted number for that run. Add database triggers preventing run-event UPDATE or DELETE.
5. `transaction()` accepts async callbacks by type. Reject thenables at runtime and use a TypeScript signature that prevents Promise-returning callbacks where possible; rollback and rethrow on all failures.
6. Strengthen SQL-level CHECK constraints for schema versions, statuses, sequence/attempt values, SHA-256 digest columns, and other indexed numeric/status fields, while retaining domain Zod validation.
7. The migration test currently creates a second unrelated in-memory database, so it proves no idempotency. Use one temporary file database, close/reopen it, and assert the migration ledger version/count stays unchanged. Also verify `journal_mode=wal`, `synchronous=2` (FULL), and `foreign_keys=1` using the store's same-connection diagnostics.
8. Test duplicate record IDs and event order violations in addition to duplicate event sequences. Keep event history append-only.

Keep all current typed save/get/list methods and table coverage. Maintain `node:sqlite` with Node >=22.18 and no new dependency. Reread both files before finishing.
