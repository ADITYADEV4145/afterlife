# Phase 01 Acceptance Checklist

This checklist tracks the Phase 01 requirements for contracts/storage, Omega workflow, checkpoint resume, distinct modes, sponsor integrations, CLI, fixture round trip, and worker recovery.

Local checks were completed on 2026-12-19. The live four-agent attempt stopped at CHAOS with Gemini `RESOURCE_EXHAUSTED`; it was not retried.

- [ ] **Contracts & Storage**
  - [x] Core data contracts defined and validated
  - [x] Storage layer persistence and retrieval operational
- [ ] **Omega Workflow & Checkpoint Resume**
  - [x] Genuine Omega workflow execution flow implemented
  - [x] Checkpoint creation and resume mechanics verified
- [ ] **Distinct Modes**
  - [x] Mode boundaries and configurations enforced
- [ ] **Sponsor Integrations**
  - [x] Read-only policy (`maxModelRequests: 4`, denied `write_file`, `edit_file`, `shell`) integrated
  - [x] Sonar status vocabulary (`pending`, `passed`, `failed`, `unavailable`, `stale`, `unknown`) supported
  - [x] Vortex detection handled when disabled
  - [x] Default AFTERLIFE model (`google/gemini-3.5-flash-lite`) configured
- [ ] **CLI**
  - [x] Command-line interface entry points and argument parsing functional
- [ ] **Fixture Round Trip**
  - [x] Fixture-mode CLI run, inspection, and event export completed
- [ ] **Worker SIGKILL Recovery**
  - [x] Worker recovery on SIGKILL tested
  - [x] Non-repeated completed operations guaranteed during recovery
- [ ] **Live Four-Agent Run**
  - [ ] Attempt completed through all four agents (blocked at CHAOS by `RESOURCE_EXHAUSTED`; no retry)

## Phase 02 — Systematic crash-consistency experiments

Phase 02 local verification passed on 2026-12-19: typecheck, lint, Prettier check, build, 75/75
unit tests, 2/2 integration tests, and 2/2 recovery tests. The final CLI fixture campaigns completed
15 experiments and 30 attempts per variant:

| Variant           | Violated experiments | Invariant violations | Application failure groups | Infrastructure failure groups |
| :---------------- | -------------------: | -------------------: | -------------------------: | ----------------------------: |
| `reference`       |                    0 |                    0 |                          0 |                             0 |
| `seeded_teaching` |                   10 |                   56 |                         28 |                             0 |

- [x] **Registered fixture and behavioral contract**
  - [x] Reference and educational seeded variants use separate local application and payment-ledger databases
  - [x] Versioned strict contract declares operations, outcomes, retry rules, recovery deadline, evidence, and all boundaries
- [x] **Bounded deterministic planning**
  - [x] Controls, reachable boundary interruptions, sequential duplicate, and synchronized concurrent double-submit are planned canonically
  - [x] Experiment and attempt IDs are distinct; budgets and pinned seeds are validated
- [x] **Owned-process execution and recovery**
  - [x] Typed boundary handshakes persist observations and explicitly continue or terminate the owned fixture process
  - [x] Recovery restarts the same fixture state; orphan processes are reconciled on worker resume
  - [x] Worker SIGKILL recovery preserves completed experiment IDs and evidence digests
- [x] **Deterministic invariants and evidence**
  - [x] Seven invariant families are evaluated from validated snapshots; in-progress recovery is not confirmed early
  - [x] Snapshot bundles, semantic failure groups, coverage formulas, and integrity-checked replay are persisted
- [x] **Omega, CLI, and documentation**
  - [x] ATLAS/CHAOS can prioritize only validated registered cases; deterministic code performs fixture actions
  - [x] Plan, experiment, matrix, failures, replay, and evidence commands are available
  - [x] Experiment, behavioral-contract, coverage, and replay documentation is present
- [x] **Measured campaigns**
  - [x] Reference campaign completed with zero violations
  - [x] Seeded-teaching campaign completed with measured violations and failure groups
