# AFTERLIFE architecture

## Observatory

The React/Vite workspace validates API projections against the [dashboard contract](dashboard-api-contract.md). Existing route IDs remain stable (for example, `?view=events` opens Black Box). SAMPLE is explicit and read-only; missing persisted evidence never falls back to sample values.

This document describes the current Phase 01 integration. For the more detailed component and data contracts, see [architecture.md](architecture.md), [behavioral-contracts.md](behavioral-contracts.md), [experiment-engine.md](experiment-engine.md), [recovery.md](recovery.md), and [repair-engine.md](repair-engine.md).

## Execution boundaries

| Label             | Meaning                                                                                   | Evidence boundary                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `LIVE`            | A workflow uses configured external model or provider integrations.                       | Persisted provider operations and their results remain distinct from fixture and replay evidence. |
| `FIXTURE_TEST`    | A workflow uses the registered deterministic checkout fixture and local adapters.         | It measures only that fixture and does not establish behavior of a real application or provider.  |
| `RECORDED_REPLAY` | A workflow consumes persisted, recorded responses rather than making live provider calls. | Replayed evidence is not a new live interaction.                                                  |
| `SAMPLE`          | The web client displays illustrative sample data, selected explicitly by `sample=1`.      | It is not a backend execution mode and does not create or recover a run.                          |

These labels are not interchangeable. A report or table must preserve the label attached to its source evidence. The execution-mode definitions are also documented in [architecture.md](architecture.md); the sample-view boundary is described in [product-experience.md](product-experience.md).

## Components and responsibilities

- **Domain and dashboard contracts** define strict versioned records and runtime-validated API payloads.
- **Storage** persists projects, runs, append-only events, workflow checkpoints, external-operation records, artifacts, leases, campaign records, and repair lifecycle data in SQLite.
- **Orchestration** delegates agent workflow execution to the installed Omega workflow runner. Its checkpoints and tool journals are persisted so a resumed worker can distinguish completed work from uncertain external effects.
- **Worker and supervisor** execute durable runs under fenced leases. The supervisor owns registered workers, applies scheduled or requested interruptions, records interruption evidence, and resumes work through the worker path.
- **Checkout experiment engine** plans only registered fixture cases. It runs the fixture process through an owned-process boundary protocol and computes invariant results from validated snapshots; agents may prioritize cases but do not issue arbitrary fixture operations.
- **Repair engine** builds evidence from persisted experiment records, obtains advisory analysis, isolates candidate changes, replays tests and cases, and applies deterministic policy. It exports review artifacts rather than merging changes.
- **API and web client** read persisted run, campaign, repair, and replay evidence. The client validates API payloads and does not turn illustrative sample data into persisted execution evidence.
- **CLI** is the explicit operator entry point for fixture experiments, campaigns, repair workflows, LOKI reporting, universe comparisons, evidence export, and other documented operations.

## Durable evidence path

The operator selects an explicit execution mode and command. The CLI persists a run and its configuration; a worker acquires a fenced lease and resumes the persisted workflow when needed. Workflow and domain events, experiment attempts, repair states, external-operation outcomes, and artifact references are stored with run identity. Artifacts are addressed by digest. API and CLI reports are projections of these persisted records, not replacements for them.

An interruption is not proof of recovery. Recovery is confirmed only from recorded state after the resumed worker completes the declared operation. Ambiguous external effects are retained for review rather than repeated as if their outcome were known. See [recovery.md](recovery.md) and [verification-policy.md](verification-policy.md).

## Current fixture boundary

The checkout experiment engine is local-only and specific to `@afterlife/fixture-checkout`. It uses separate application and ledger databases, synthetic requests, a registered fixture manifest, and a deterministic runner. The `reference` variant supplies expected behavior; `seeded_teaching` deliberately contains the educational idempotency behavior described in [experiment-engine.md](experiment-engine.md). Neither variant is a third-party application or payment service.

The parallel-universe feature is another `FIXTURE_TEST` workflow over this registered fixture. It records comparisons against the normal universe and stores replay-bundle artifacts. Its unit logic has tests, but no end-to-end `universes run` was executed for this delivery; see [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md).
