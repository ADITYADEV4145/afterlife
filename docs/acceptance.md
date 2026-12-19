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

## Phase 03 — Autonomous investigation, repair, and verification

Implementation is manual. Local verification and the measured fixture repair run completed on
2026-12-19. The good candidate is reviewable but not fully verified: its expected behavior change
and unavailable external quality evidence remain visible to human reviewers.

- [x] **Evidence and task**
  - [x] Build a deterministic, secret-free versioned RepairTask from persisted Phase 02 records
  - [x] Validate PHOENIX source references and keep its analysis advisory
- [x] **Candidate isolation**
  - [x] Verify the regression fails on the original revision for the intended invariant
  - [x] Apply candidate changes only in `.afterlife/worktrees/<candidateId>`
  - [x] Enforce forbidden-path, test-content, diff-budget, and final-scope checks on candidate changes
- [x] **Independent verification**
  - [x] Run candidate tests, original failure replay, controls, and boundary cases through Phase 02
  - [x] Keep unavailable SonarQube/Vortex evidence distinct from passing evidence
  - [x] Demonstrate a good fixture candidate and a rejected bad fixture candidate
- [x] **Durability and review**
  - [x] SIGKILL the worker mid-repair and resume without repeating a completed step
  - [x] Export a reviewable patch and integrity-checked evidence bundle without merging

### Measured repair run

Run `d780ba5b-fd9e-4473-a91a-c05a9f654a4a`, task
`dcdb3e75-2847-5f54-a4f3-d195174a4800`, used `fixture_test` mode against source campaign
`4ccd4c82-456c-4104-a10d-3ad27d2df58a`.

| Candidate                                                 | Verdict                                                    | ARGUS / scope result                                                                                                                                                    |
| :-------------------------------------------------------- | :--------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Good fixture candidate `a818249c2d2895befeabeaa6e4649847` | `ready_for_review` (`review_required`, not fully verified) | 15/15 experiments and 30 attempts; 10/10 original failures, 4/4 controls, 9/9 boundary cases passed; zero violated experiments, invariant violations, or failure groups |
| Bad fixture candidate `d604ef4db28d172953034380062d9d35`  | `rejected_scope`                                           | Rejected for forbidden and out-of-scope changes to `packages/experiments/src/evaluation.ts`                                                                             |

The regression failed as expected on the original revision and passed in the candidate worktree.
The candidate's existing unit and recovery commands passed. Its existing integration command retained
one failed seeded-teaching assertion classified as the expected `seeded_fixture_repaired` behavior
change; it is not counted as passing. SonarQube was unavailable because `SONAR_TOKEN` was not
configured, and Vortex was unavailable. These quality checks remain blockers, and `fullyVerified`
remains false.

Local verification passed: `npm ci --ignore-scripts`, typecheck, lint, Prettier check, build, 95/95
unit tests, 2/2 integration tests, and 3/3 recovery tests. The recovery suite serializes its
process-level tests. The install reported 7 audit vulnerabilities (3 moderate, 1 high, 3 critical).

Evidence: `/home/ubuntu/phase3-evidence/repair-start-final4.json`,
`/home/ubuntu/phase3-evidence/repair-inspect-final4.json`,
`/home/ubuntu/phase3-evidence/repair-export-final4.json`,
`/home/ubuntu/phase3-evidence/repair-export-final4.md`, and
`/home/ubuntu/phase3-evidence/repair-export-final4.patch`.
