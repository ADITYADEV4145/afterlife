# Candidate Isolation

Each candidate receives a stable ID derived from its task and candidate kind, and a detached Git
worktree under `.afterlife/worktrees/<candidateId>`. The worktree starts at the revision pinned by
the repair task; the main checkout is not modified.

For the registered checkout repair, only these files are approved:

- `fixtures/checkout/src/process.ts`
- `fixtures/checkout/src/repair-idempotency.regression.test.ts`

The independent experiment contract and evaluator, orchestration, storage, quality configuration,
and recorded evidence are forbidden. Auditing includes tracked and untracked files, content checks
for disabled/focused tests and task-specific hardcoding, maximum changed-file count, diff byte
limits, and a final post-verification audit. Candidate commands run with bounded time/output and a
trusted child-process path.

The `good` fixture candidate applies the recorded change from request-level identity to stable
intent-level idempotency. The `bad` fixture candidate modifies a forbidden experiment-evaluator
file; it exists only to demonstrate deterministic scope rejection and is labeled `fixture`.

Worktrees and patch evidence are retained for review. Removing a candidate or its evidence is an
explicit operator decision; the workflow never merges or cleans up a candidate automatically.
