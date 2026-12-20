# Project status

This consolidated status preserves evidence from the accepted Observatory integration
`2dfab220e13325cbcf589982a4658d04202f29c6`, Dispatch, and the Phase 04 launch branch. The
branch-scoped results below are historical; feature classifications and evidence limits are
maintained in [docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md) and
[docs/VERIFICATION_MATRIX.md](docs/VERIFICATION_MATRIX.md).

## Eligibility and repository history

| Record                   | Value                  | Source                                                   |
| ------------------------ | ---------------------- | -------------------------------------------------------- |
| Repository creation time | `2026-12-19T14:22:08Z` | `gh api repos/ADITYADEV4145/afterlife --jq .created_at`. |
| First commit author time | `2026-12-19T14:49:04Z` | `git log --reverse --format=%aI \| head -1`.             |

The older `afterlive` prototype predates this repository. That history should be disclosed for transparent organizer review; it must not be rewritten. This note is project-history context supplied by the project lead, not a conclusion derived from the creation and first-commit timestamps above.

## Evidence state

| Evidence label    | Current scope                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LIVE`            | Live PHOENIX/Tirion observations and their failures are recorded in [docs/SPONSOR_FEEDBACK.md](docs/SPONSOR_FEEDBACK.md). The accepted protected-harness fix has not been run live.                                                                                                                                                                                                          |
| `FIXTURE_TEST`    | A supervisor campaign is recorded in `/home/ubuntu/repos/afterlife-supervisor/.afterlife/supervisor-campaign/campaign.sqlite` under campaign `a37688b7-918b-4d09-9db7-073761141c92`; its two scheduled interruptions recovered with no repeated completed work and no lost work, as detailed in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). The six-hour campaign remains unrun. |
| `RECORDED_REPLAY` | This remains distinct from live execution and fixture execution; it consumes saved responses or recorded fixture observations without a new live request.                                                                                                                                                                                                                                       |
| `SAMPLE`          | The web sample view is illustrative only and does not create persisted workflow evidence.                                                                                                                                                                                                                                                                                                    |

The fixture campaign observations and durations are documented with their database path in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). The LOKI detector matrix and parallel-universe end-to-end scenarios remain unmeasured; see [docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md).

## Recorded integration checks

At the accepted feature integration tip `2dfab220`, `npm run typecheck`, `npm run lint`, and
`npm run format:check` passed; `npm test` passed with 38 files and 225 tests. The recorded check
is summarized in [docs/VERIFICATION_MATRIX.md](docs/VERIFICATION_MATRIX.md). This does not claim
that integration/recovery suites, a campaign, a live run, or a visual dashboard check occurred as
part of the documentation task.

## Installed versions

| Component                         | Version or source           | Provenance                                                                                                                                |
| --------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                           | `v24.22.3`                  | `node --version`; also `/home/ubuntu/baseline/versions.txt`.                                                                              |
| npm                               | `10.8.3`                    | `npm --version`; also `/home/ubuntu/baseline/versions.txt`.                                                                               |
| Omega core, memory, and SDK       | `1.3.0`                     | Installed package metadata and `/home/ubuntu/baseline/versions.txt`.                                                                      |
| Tirion                            | `0.4.0.980+ed94bc524628`    | `tirion --version`; also `/home/ubuntu/baseline/versions.txt`.                                                                            |
| SQLite driver                     | Node built-in `node:sqlite` | `/home/ubuntu/baseline/versions.txt` and `packages/storage/src/index.ts`; no separate `sqlite3` or `better-sqlite3` package is installed. |
| React                             | `19.3.1`                    | Installed `node_modules/react/package.json` and `/home/ubuntu/baseline/versions.txt`.                                                     |
| Vite                              | `6.4.6`                     | Installed `node_modules/vite/package.json` and `/home/ubuntu/baseline/versions.txt`.                                                      |
| Playwright and `@playwright/test` | `1.66.1`                    | Installed package metadata and `/home/ubuntu/baseline/versions.txt`.                                                                      |

Current implementation status and blockers are detailed in [docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md), [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md), and the verbatim [docs/SPONSOR_FEEDBACK.md](docs/SPONSOR_FEEDBACK.md).

## Historical Phase 03 verification

The launch branch recorded `npm ci --ignore-scripts`, typecheck, lint, Prettier check, build,
95/95 unit tests, 2/2 integration tests, and 3/3 serialized recovery tests on 2026-12-19. That
install reported seven audit vulnerabilities (three moderate, one high, three critical); this is
a historical branch result, not the current dependency audit.

Its fixture repair run `d780ba5b-fd9e-4473-a91a-c05a9f654a4a` reached `ready_for_review` for the
good candidate with a `review_required` policy verdict and `fullyVerified: false`. It replayed
15/15 experiments and 30 attempts: 10/10 original failures, 4/4 controls, and 9/9 boundaries
passed, with zero violated experiments, invariant violations, or failure groups. The seeded-teaching
integration assertion remained a recorded expected behavior change; SonarQube and Vortex evidence
were unavailable, and the deliberately bad candidate was rejected for a forbidden file-scope
change. Inspect and export evidence is under `/home/ubuntu/phase3-evidence/`; see
[acceptance](docs/acceptance.md) and [build log](docs/BUILD_LOG.md).

## Phase 04 — Launch experience

The separate public site plays two recorded checkout fixture attempts without keys or external
requests. Share Studio exports explicitly reviewed public drafts from a completed dashboard
report. Phase 04 report connectors assemble persisted run, experiment, repair, recovery, quality,
and evidence data; every rendered report labels its execution mode, and ambiguous `sending`
records are held for human review rather than retried. This is not a new live integration run,
six-hour campaign, or passing quality-gate claim. See the [launch status](docs/STATUS.md),
[demo runbook](docs/DEMO_RUNBOOK.md), and [verification matrix](docs/VERIFICATION_MATRIX.md).
