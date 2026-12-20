# Project status

This status snapshot is based on the accepted feature integration `2dfab220e13325cbcf589982a4658d04202f29c6` on `devin/1797790000-phase01-integration`. The documentation changes are separate from that feature commit. Feature classifications and evidence limits are maintained in [docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md) and [docs/VERIFICATION_MATRIX.md](docs/VERIFICATION_MATRIX.md).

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
| `RECORDED_REPLAY` | This remains distinct from live execution and fixture execution; it consumes saved provider responses.                                                                                                                                                                                                                                                                                       |
| `SAMPLE`          | The web sample view is illustrative only and does not create persisted workflow evidence.                                                                                                                                                                                                                                                                                                    |

The fixture campaign observations and durations are documented with their database path in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). The LOKI detector matrix and parallel-universe end-to-end scenarios remain unmeasured; see [docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md).

## Recorded integration checks

At the accepted feature integration tip, `npm run typecheck`, `npm run lint`, and `npm run format:check` passed; `npm test` passed with 38 files and 225 tests. The recorded check is summarized in [docs/VERIFICATION_MATRIX.md](docs/VERIFICATION_MATRIX.md). This does not claim that integration/recovery suites, a campaign, a live run, or a visual dashboard check occurred as part of the documentation task.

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
