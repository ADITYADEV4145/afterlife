# Tirion task 26: versioned artifacts and reconciled JSONL event export

After worker leases and operation journaling are complete, add artifact I/O and database-backed event export. Work only in `packages/domain/src/index.ts`, `packages/domain/src/index.test.ts`, `packages/storage/src/index.ts`, and focused storage tests (a new source file for artifact I/O is allowed if the storage package exports it). Do not run verification commands.

Requirements:

- Extend the versioned `Artifact` contract with a positive integer artifact version; update its tests and SQLite migration without rewriting any previously applied migration. Artifacts remain run-scoped and public metadata must expose only opaque logical references, never arbitrary filesystem paths.
- Implement atomic, run-scoped, versioned artifact writes beneath an injected artifact root. Reject unsafe IDs/names and any path escape, create a unique temp file in the destination directory, write and flush content, then atomically rename. Compute SHA-256 and byte size from the exact bytes written.
- Verify SHA-256 and size when reading artifacts. A changed/corrupt file must fail closed. Enforce unique `(run_id, logical_reference, version)` and never overwrite an earlier artifact version.
- Implement JSONL event export/reconciliation from SQLite as the source of truth. Export must sort by numeric sequence order, atomically replace the JSONL file, and reconcile after interruption by rewriting the exact database event history (no duplicate/missing events). Restrict run IDs and output paths to approved roots.
- Tests use temporary directories only: valid versioned writes/reads, digest mismatch/corruption, duplicate version rejection, traversal/symlink escape rejection, and export reconciliation after an intentionally partial/stale JSONL file.
- Maintain append-only database event history and all lease/operation-journal behavior.

Reread changed files before finishing. No network calls or new dependencies.
