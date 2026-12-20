# AFTERLIFE Phase 01 Architecture

> **Implementation status:** Phase 01 domain, storage, integrations, agents, orchestration, worker, and CLI behavior is implemented. Execution and test results remain subject to the checklist in `docs/acceptance.md`.

## Purpose

AFTERLIFE is an autonomous software resilience engineering platform. Its intended workflow evaluates whether a disposable application preserves expected behavior during interruption, records reproducible evidence, delegates candidate repairs to Tirion, independently verifies repair results, and produces engineering reports.

## Workspace boundaries

- **Domain:** Versioned, runtime-validated contracts for projects, runs, agents, experiments, observations, invariants, failures, repair candidates, verification, artifacts, external operations, events, and reports.
- **Storage:** SQLite migrations and transactions for the domain records used in Phase 01, append-only run events, workflow checkpoints, external-operation records, and worker leases. Later experiment tables remain extension points.
- **Integrations:** Tirion inspection and repair delegation, SonarQube quality status, and Vortex detection. Subprocess calls use argument arrays, approved workspace roots, explicit timeouts/output caps, sanitized environments, and controlled child-process paths.
- **Agents:** ATLAS, CHAOS, PHOENIX, and ARGUS are represented with `agent` from `@future-agi/omega-sdk`; provider registration uses the package's `ProviderRegistry` API.
- **Orchestration:** The published Omega 1.3.0 `AgentWorkflowRunner` owns execution. Checkpoints are persisted synchronously. Omega's SQLite tool journal and AFTERLIFE's external-operation journal prevent unsafe repetition of completed tools and ambiguous Tirion calls.
- **Worker:** A separate process executes durable runs under leases and fencing tokens, and supports graceful shutdown and restart.
- **CLI:** Operator commands include `doctor`, `init`, `run`, `status`, `runs`, `resume`, `events`, `inspect`, `export`, `cancel`, and `repair start|inspect|export`.

## Durable evidence

SQLite uses versioned migrations, foreign keys, WAL mode, and `synchronous=FULL`. Artifacts are run-scoped, atomically written, and validated by digest. JSONL event exports are reconciled with database history after interruption. External-operation records distinguish completed, interrupted, and ambiguous acknowledgments; the system does not claim exactly-once effects for arbitrary external services.

## Execution modes

- **`live`:** Uses configured real provider integrations.
- **`fixture_test`:** Uses explicit deterministic local adapters and harmless disposable fixtures.
- **`recorded_replay`:** Replays recorded evidence without calling live providers.

These modes remain separate so fixture or replay results cannot be reported as live model calls. The included checkout sample is a deterministic local artifact, not an application runtime experiment.

Phase 03 creates a separate repair run linked to a completed Phase 02 campaign. It packages
persisted evidence, executes bounded PHOENIX and ARGUS agents through Omega, verifies a baseline
regression before candidate repair, and isolates every candidate in a deterministic Git worktree.
Deterministic policy evaluates measured evidence; agent claims cannot select a verdict. The workflow
exports a review bundle and patch but never merges a candidate.

## Morning Report and Dispatch

The loopback API projects persisted records into `Report.handover`, a versioned, Zod-validated Dispatch payload with explicit evidence source and nullable measured quantities. The legacy morning-report fields remain for compatibility. The dashboard, deterministic text renderer, provider previews and SVG exports consume the handover; PUBLIC output is restricted to source, outcome and selected aggregates.

The Dispatch provider interface is independent of the dashboard. The SQLite outbox keys work by report, destination, channel, schema version and purpose, claims a row before requesting delivery, and holds ambiguous outcomes pending reconciliation rather than guessing. `afterlife dispatch run-due` is a one-shot scheduler; invoke it periodically using the [Dispatch runbook](dispatch.md). The dashboard API validates WhatsApp status callbacks and stores server-redacted share snapshots. Existing CLI `notify` is unchanged.
