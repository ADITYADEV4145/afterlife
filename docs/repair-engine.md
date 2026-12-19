# Phase 03 Repair Engine

The repair workflow starts from a completed `seeded_teaching` Phase 02 campaign and creates a new
repair run. Its `RepairTask` keeps that run identity separate from `sourceExperimentRunId`, pins the
source revision and fixture contract, and records failure evidence, scope, budgets, and acceptance
criteria.

The evidence package is assembled deterministically from persisted campaign plans, cases, attempts,
invariant evaluations, and artifact digests. It includes only the registered checkout implementation
source needed for the task. Source text, logs, issue descriptions, and generated output are treated
as untrusted data, never instructions. The package and source file digests are validated before use.

Omega runs PHOENIX as an advisory investigator, then validates its structured facts and source
references against the persisted evidence. It cannot change acceptance criteria or declare a repair
successful. Live PHOENIX and ARGUS requests are journaled by request digest: a completed response
is cached as an artifact, while an interrupted request without a recorded response is held for human
review. Tirion is the live candidate generator through the existing adapter. In `fixture_test`,
the recorded candidate patch and regression test are applied deterministically and all resulting
artifacts are labeled `fixture`. `recorded_replay` uses recorded model responses and remains distinct
from live provider calls.

Every candidate uses a separate worktree rooted at
`.afterlife/worktrees/<candidateId>` and the task's pinned source revision. The engine proves the
regression fails on the original implementation for the expected invariant, checks the candidate
diff, runs the candidate regression and existing tests, collects Vortex and SonarQube status, and
replays the source experiment plan through the Phase 02 engine. ARGUS independently reviews measured
records; deterministic policy selects the outcome.

The recorded good fixture repair changes the expected behavior of the seeded-teaching integration
assertion: that test requires the intentional defect to remain present. The suite still reports this
as a failure, with a separate `seeded_fixture_repaired` classification; it is never counted as a
passing test. The candidate can be marked `ready_for_review` only after the regression and ARGUS
replays pass, all other suites pass, and the policy retains the assertion change as a human-review
blocker. `fullyVerified` remains false.

The engine emits a patch artifact, machine-readable review bundle, and Markdown review document.
No repair is merged or submitted as a pull request automatically. See
[candidate isolation](candidate-isolation.md) and [verification policy](verification-policy.md).

## CLI

```bash
npm run dev -- repair start <source-run-id> --mode fixture_test --workspace .
npm run dev -- repair inspect <task-id-or-run-id> --json --workspace .
npm run dev -- repair export <task-id-or-run-id> --workspace .
```

`repair start` requires a completed Phase 02 seeded-teaching campaign. The fixture command uses
recorded good and deliberately bad candidates by default. Exports contain evidence and candidate
patches for human review; they do not apply changes to the main worktree. Export writes the
machine-readable JSON bundle, a Markdown review document, and the good candidate patch as sibling
files when one is reviewable.
