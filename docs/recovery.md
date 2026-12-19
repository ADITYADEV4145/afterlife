# AFTERLIFE Phase 01 Recovery

> **Implementation status:** Recovery mechanisms and the process-level SIGKILL test are implemented. Their verification results are recorded in `docs/acceptance.md`.

## Checkpoints and resume

Omega workflow checkpoints are persisted synchronously to SQLite. A restarted worker resumes from the latest checkpoint. The Omega SQLite tool journal is stored under the configured artifacts directory; tool-node results are replayed rather than executed again. Workflow state, run events, and attempts remain linked to their project, run, and correlation identifiers.

## SQLite, leases, and fencing

Storage uses SQLite with WAL, `synchronous=FULL`, foreign keys, migrations, and transactions. Worker leases include fencing tokens so stale workers cannot update current run state after reassignment. Verification is tracked separately from implementation.

## Event and operation reconciliation

Run events are append-only. JSONL exports reconcile against database history after interruption. The external-operation journal distinguishes completed work, interrupted work, and effects whose acknowledgment was not recorded. Stale Tirion operations become `unknown` and are not automatically relaunched. AFTERLIFE does not promise exactly-once effects for arbitrary systems.

## SIGKILL acceptance test

The recovery test starts a worker, persists completed agent and sample-observation work, sends `SIGKILL` while CHAOS is in progress, then starts a fresh worker to resume. It checks completed work is not repeated, attempt history is preserved, and the run reaches a terminal state. This does not claim that arbitrary application recovery has been tested.
