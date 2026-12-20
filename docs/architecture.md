# AFTERLIFE Architecture

> **Implementation status:** Phase 01 domain, storage, integrations, agents, orchestration, worker, and CLI behavior is implemented. Execution and test results remain subject to the checklist in `docs/acceptance.md`.

## Public site and Share Studio

`apps/site` is a separate static Vite/React workspace. It consumes a public, allowlisted export
of two checkout attempts and an extract of the original campaign's Morning Report. It has no
API endpoint, credential flow, or experiment execution. The site plays a small set of beats
mapped to ordered captured events, while its evidence view shows the underlying event order.
See the [demo runbook](DEMO_RUNBOOK.md).

Share Studio is a dashboard view, backed by the existing run index, Morning Report, and incident
replay read paths. Its public projection rejects cross-run or incomplete reports, accepts only
validated aggregate counts and fixed labels, and gates downloads and platform composers on
explicit review of the current preview. It does not publish or modify a campaign. The existing
case-sensitive URL `docs/architecture.md` remains canonical.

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

## Scope and related contracts

This document describes the current Phase 01 integration. For more detailed component and data
contracts, see [behavioral-contracts.md](behavioral-contracts.md),
[experiment-engine.md](experiment-engine.md), [recovery.md](recovery.md), and
[repair-engine.md](repair-engine.md).

## Observatory

The React/Vite workspace validates API projections against the [dashboard contract](dashboard-api-contract.md). Existing route IDs remain stable (for example, `?view=events` opens Black Box). SAMPLE is explicit and read-only; missing persisted evidence never falls back to sample values.

## Evidence labels

| Label             | Meaning                                                                                   | Evidence boundary                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `LIVE`            | A workflow uses configured external model or provider integrations.                       | Persisted provider operations and their results remain distinct from fixture and replay evidence. |
| `FIXTURE_TEST`    | A workflow uses the registered deterministic checkout fixture and local adapters.         | It measures only that fixture and does not establish behavior of a real application or provider.  |
| `RECORDED_REPLAY` | A workflow consumes persisted, recorded responses rather than making live provider calls. | Replayed evidence is not a new live interaction.                                                  |
| `SAMPLE`          | The web client displays illustrative sample data, selected explicitly with `sample=1`.    | It is not a backend execution mode and does not create or recover a run.                          |

These labels are not interchangeable. A report or table must preserve the label attached to its
source evidence. The sample-view boundary is described in [product-experience.md](product-experience.md).

## Components and responsibilities

- **Domain and dashboard contracts** define strict versioned records and runtime-validated API payloads.
- **Storage** persists projects, runs, append-only events, workflow checkpoints, external-operation
  records, artifacts, leases, campaign records, and repair lifecycle data in SQLite.
- **Orchestration** delegates agent workflow execution to the installed Omega workflow runner. Its
  checkpoints and tool journals are persisted so a resumed worker can distinguish completed work
  from uncertain external effects.
- **Worker and supervisor** execute durable runs under fenced leases. The supervisor owns registered
  workers, applies scheduled or requested interruptions, records interruption evidence, and resumes
  work through the worker path.
- **Checkout experiment engine** plans only registered fixture cases. It runs the fixture process
  through an owned-process boundary protocol and computes invariant results from validated
  snapshots; agents may prioritize cases but do not issue arbitrary fixture operations.
- **Repair engine** builds evidence from persisted experiment records, obtains advisory analysis,
  isolates candidate changes, replays tests and cases, and applies deterministic policy. It exports
  review artifacts rather than merging changes.
- **API and web client** read persisted run, campaign, repair, and replay evidence. The client
  validates API payloads and does not turn illustrative sample data into persisted execution
  evidence.
- **CLI** is the explicit operator entry point for fixture experiments, campaigns, repair workflows,
  LOKI reporting, universe comparisons, evidence export, and the Dispatch due-run scheduler.

## Durable evidence path

The operator selects an explicit execution mode and command. The CLI persists a run and its
configuration; a worker acquires a fenced lease and resumes the persisted workflow when needed.
Workflow and domain events, experiment attempts, repair states, external-operation outcomes, and
artifact references are stored with run identity. Artifacts are addressed by digest. API and CLI
reports are projections of these persisted records, not replacements for them.

An interruption is not proof of recovery. Recovery is confirmed only from recorded state after the
resumed worker completes the declared operation. Ambiguous external effects are retained for review
rather than repeated as if their outcome were known. See [recovery.md](recovery.md) and
[verification-policy.md](verification-policy.md).

## Current fixture boundary

The checkout experiment engine is local-only and specific to `@afterlife/fixture-checkout`. It uses
separate application and ledger databases, synthetic requests, a registered fixture manifest, and a
deterministic runner. The `reference` variant supplies expected behavior; `seeded_teaching`
deliberately contains the educational idempotency behavior described in
[experiment-engine.md](experiment-engine.md). Neither variant is a third-party application or
payment service.

The parallel-universe feature is another `FIXTURE_TEST` workflow over this registered fixture. It
records comparisons against the normal universe and stores replay-bundle artifacts. Its unit logic
has tests, but no end-to-end `universes run` was executed for this delivery; see
[IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md).

## Morning Report and Dispatch

The loopback API projects persisted records into `Report.handover`, a versioned, Zod-validated Dispatch payload with explicit evidence source and nullable measured quantities. The legacy morning-report fields remain for compatibility. The dashboard, deterministic text renderer, provider previews and SVG exports consume the handover; PUBLIC output is restricted to source, outcome and selected aggregates.

The Dispatch provider interface is independent of the dashboard. The SQLite outbox keys work by report, destination, channel, schema version and purpose, claims a row before requesting delivery, and holds ambiguous outcomes pending reconciliation rather than guessing. `afterlife dispatch run-due` is a one-shot scheduler; invoke it periodically using the [Dispatch runbook](dispatch.md). The dashboard API validates WhatsApp status callbacks and stores server-redacted share snapshots. Existing CLI `notify` is unchanged.
