# Project Status

Phase 01 implementation and local verification completed on 2026-12-19. A single live attempt reached CHAOS and stopped after Gemini returned `RESOURCE_EXHAUSTED`; no retry was made.

| Component                | Status      | Notes                                                                                                                                                                          |
| :----------------------- | :---------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain contracts         | Implemented | Versioned Zod records, execution modes, safe child-process helpers, and transition rules                                                                                       |
| Durable storage          | Implemented | SQLite WAL, `synchronous=FULL`, foreign keys, migrations, artifacts, leases, checkpoints, and operation journaling                                                             |
| Sponsor integrations     | Implemented | Tirion process adapter, SonarQube freshness-aware quality status, and independent Vortex detection                                                                             |
| Omega orchestration      | Implemented | Four-agent workflow with synchronous checkpoints and resume support                                                                                                            |
| Worker/CLI               | Implemented | Run, resume, status, events, inspect, export, cancel, init, and doctor commands                                                                                                |
| Fixture and replay modes | Implemented | Deterministic providers remain separate from live model routing                                                                                                                |
| Worker recovery          | Implemented | SIGKILL recovery test covers checkpoint resume and preserves attempt history                                                                                                   |
| Verification             | Passed      | `npm ci --ignore-scripts`, typecheck, lint, Prettier, build, 58/58 unit tests, 1/1 integration test, 1/1 recovery test, doctor, and fixture CLI run→inspect→export (40 events) |
| Live four-agent run      | Blocked     | One attempt failed at CHAOS with Gemini `RESOURCE_EXHAUSTED`; PHOENIX and ARGUS did not run, and no retry was made                                                             |

The Tirion-generated foundation and result files remain preserved. The remaining Phase 01 implementation was completed manually after the recorded free-tier quota exhaustion on 2026-12-19; the file-level split is documented in `docs/BUILD_LOG.md`.

`doctor --json` detected Tirion at `/home/ubuntu/.local/bin/tirion` and registered `google:gemini-3.5-flash-lite`. Its `credentialConfigured` field was false because no API key was passed to the doctor command; the live attempt received the requested key through the process environment.

## Phase 02 — Checkout experiments

The registered checkout fixture, deterministic plan and evaluator, owned-process runner, Omega
workflow integration, persistence, replay, CLI commands, and documentation were implemented
manually. Phase 02 verification passed on 2026-12-19: `npm ci --ignore-scripts`, typecheck, lint,
Prettier check, build, 75/75 unit tests, 2/2 integration tests, and 2/2 recovery tests.

The final CLI `fixture_test` campaigns both completed all 15 experiments and 30 attempts:

| Variant           | Violated experiments | Invariant violations | Application failure groups | Infrastructure failure groups |
| :---------------- | -------------------: | -------------------: | -------------------------: | ----------------------------: |
| `reference`       |                    0 |                    0 |                          0 |                             0 |
| `seeded_teaching` |                   10 |                   56 |                         28 |                             0 |

Campaign exports and recorded evidence are in `/home/ubuntu/phase2-evidence/`. See
`docs/experiment-engine.md`, `docs/behavioral-contracts.md`, `docs/coverage.md`, and
`docs/replay.md`.
