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
