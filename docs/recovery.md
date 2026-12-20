# AFTERLIFE Phase 01 Recovery

> **Implementation status:** Recovery mechanisms and process-level SIGKILL tests are implemented and passed 3/3 on 2026-12-19, including repair-worker resume. Their results are recorded in `docs/acceptance.md`.

## Checkpoints and resume

Omega workflow checkpoints are persisted synchronously to SQLite. A restarted worker resumes from the latest checkpoint. The Omega SQLite tool journal is stored under the configured artifacts directory; tool-node results are replayed rather than executed again. Workflow state, run events, and attempts remain linked to their project, run, and correlation identifiers.

## SQLite, leases, and fencing

Storage uses SQLite with WAL, `synchronous=FULL`, foreign keys, migrations, and transactions. Worker leases include fencing tokens so stale workers cannot update current run state after reassignment. Verification is tracked separately from implementation.

## Event and operation reconciliation

Run events are append-only. JSONL exports reconcile against database history after interruption. The external-operation journal distinguishes completed work, interrupted work, and effects whose acknowledgment was not recorded. Stale Tirion operations become `unknown` and are not automatically relaunched. AFTERLIFE does not promise exactly-once effects for arbitrary systems.

## Durable recovery receipts

Every lease acquisition is recorded as a `worker.lease_acquired` run event, including whether an expired lease was taken over and its prior fencing token. Resumed runs create a durable recovery receipt linked to the run and the checkpoint used to resume. The receipt records completed work observed in workflow checkpoints or durable experiment and repair records, then records work observed during the resumed attempt and its outcome when that attempt finishes. An interrupted resume leaves an incomplete receipt rather than implying completion. `afterlife inspect <runId>` includes the run's recovery receipts.

## SIGKILL acceptance test

The recovery test starts a worker, persists completed agent and sample-observation work, sends `SIGKILL` while CHAOS is in progress, then starts a fresh worker to resume. It checks completed work is not repeated, attempt history is preserved, and the run reaches a terminal state. This does not claim that arbitrary application recovery has been tested.

Repair steps persist started, completed, failed, and ambiguous states. Idempotent local work can be
reconciled from its workspace and recorded digest; an uncertain live Tirion invocation is held for
human review rather than repeated. Live PHOENIX and ARGUS model requests use the same durable
operation journal: completed responses are replayed from integrity-checked artifacts, while a
request with no recorded response remains blocked for human review. The Phase 03 process-level test
kills the worker after the candidate regression baseline step has completed, resumes it in a fresh
process, and compares the persisted step result to verify it was not repeated.
The recovery suite runs these worker-process tests serially to avoid overlapping subprocess work.
