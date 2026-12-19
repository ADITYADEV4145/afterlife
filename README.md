# AFTERLIFE

AFTERLIFE is an autonomous software resilience engineering platform. It evaluates whether applications preserve expected business behavior during interruptions, records reproducible evidence, delegates candidate repairs to Tirion, verifies repairs independently, and produces engineering reports.

## Requirements

- Node.js `>=22.18.0`

## Quick start

```bash
npm ci --ignore-scripts
npm run dev -- doctor --json
npm run dev -- init --workspace .
npm run dev -- run --workspace . --mode fixture_test --json
```

Fixture runs use deterministic local responses and do not call external providers. For live agent runs, configure `GOOGLE_API_KEY`. A live repair explicitly started with `repair start` delegates candidate generation to Tirion; fixture repair uses the recorded candidate patch and regression test. SonarQube and Vortex remain optional external integrations and are reported unavailable when not configured.

The registered checkout fixture at `fixtures/checkout/` is a local-only synthetic application
with separate application and payment-ledger databases. Phase 02 interrupts only this fixture at
declared boundaries; it does not execute arbitrary application code.

## Local dashboard

From the repository root, seed a fixture campaign and use the printed campaign run ID to record a
repair review:

```bash
export AFTERLIFE_DB_PATH="$PWD/.afterlife/afterlife.sqlite"
npm run dev -- experiment checkout --variant seeded_teaching --json
npm run dev -- repair start <campaign-run-id> --mode fixture_test --json
npm run build
node apps/api/dist/main.js
```

In another terminal, run `npm run dev -w @afterlife/web` and open http://127.0.0.1:3000. Vite
proxies to the loopback API on port 8787. The dashboard reads persisted evidence; use the CLI to
launch runs. Worker interruption and restore are unavailable without a local supervisor.

Run `npm run test:browser:real -w @afterlife/web` with the same absolute `AFTERLIFE_DB_PATH`.
Set `AFTERLIFE_SCREENSHOT_DIR` to capture desktop and mobile views.

## CLI

| Command                                                                                       | Purpose                                                                                      |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run dev -- doctor --json`                                                                | Check runtime, Omega provider registration, Tirion, Vortex, SonarQube, and storage readiness |
| `npm run dev -- init --workspace <path>`                                                      | Initialize project metadata and durable storage                                              |
| `npm run dev -- run --mode <live\|fixture_test\|recorded_replay> --workspace <path>`          | Start a resilience workflow                                                                  |
| `npm run dev -- status <run-id>`                                                              | Show run status, checkpoints, and external operations                                        |
| `npm run dev -- resume <run-id>`                                                              | Resume from the latest durable workflow checkpoint                                           |
| `npm run dev -- events <run-id>`                                                              | List sanitized run events                                                                    |
| `npm run dev -- inspect <run-id>`                                                             | Inspect the result artifact, checkpoints, and evidence references                            |
| `npm run dev -- export <run-id>`                                                              | Export run events as JSONL                                                                   |
| `npm run dev -- cancel <run-id>`                                                              | Request cancellation of a running workflow                                                   |
| `npm run dev -- plan checkout [--variant reference\|seeded_teaching]`                         | Print the deterministic checkout experiment plan                                             |
| `npm run dev -- experiment checkout [--variant reference\|seeded_teaching] [--output <file>]` | Run and optionally export the bounded checkout campaign                                      |
| `npm run dev -- matrix <run-id> [--output <file>]`                                            | Show or export boundary, experiment, invariant, and recovery coverage                        |
| `npm run dev -- failures <run-id> [--output <file>]`                                          | Show or export grouped application and infrastructure failures                               |
| `npm run dev -- replay <experiment-id>`                                                       | Reconstruct recorded evidence without executing the fixture                                  |
| `npm run dev -- replay <experiment-id> --execute`                                             | Create a new attempt using the original pinned configuration                                 |
| `npm run dev -- evidence <experiment-id> --output <directory>`                                | Export integrity-checked recorded evidence                                                   |
| `npm run dev -- repair start <source-run-id> --mode <live\|fixture_test\|recorded_replay>`    | Start a bounded repair workflow from a completed seeded-teaching campaign                    |
| `npm run dev -- repair inspect <task-id\|run-id> [--json]`                                    | Inspect persisted repair steps, external operations, status, and artifacts                   |
| `npm run dev -- repair export <task-id\|run-id> [--output <file>]`                            | Export JSON evidence, Markdown review, and a reviewable patch sidecar                        |
| `npm run dev -- notify <run-id> [--dry-run] [--json]`                                         | Render or deliver the persisted run report                                                   |
| `npm run dev -- notify channels [--json]`                                                     | Show channel readiness with recipients masked                                                |
| `npm run dev -- run --notify`                                                                 | Deliver reports after the run completes                                                      |

Use `--json` for machine-readable output. `--replay-file` supplies a JSON array of recorded response strings for `recorded_replay`.
See [experiment engine](docs/experiment-engine.md), [behavioral contracts](docs/behavioral-contracts.md),
[coverage](docs/coverage.md), and [replay](docs/replay.md) for the Phase 02 workflow and semantics.
See [repair engine](docs/repair-engine.md), [verification policy](docs/verification-policy.md),
and [candidate isolation](docs/candidate-isolation.md) for Phase 03 safety and review behavior.
See [report notifications](docs/notifications.md) for channel configuration, delivery safety, and
report semantics.

## Phase status

Phase 01 local verification passed. Its single live attempt stopped at CHAOS after Gemini returned
`RESOURCE_EXHAUSTED`; the four-agent live run did not complete and was not retried. Final Phase 02
CLI campaigns completed 15 experiments and 30 attempts per variant: `reference` recorded zero
violations and failure groups, while `seeded_teaching` recorded 10 violated experiments, 56
invariant violations, and 28 application failure groups. Both reported zero infrastructure failure
groups. See `STATUS.md`, `docs/acceptance.md`, and `docs/BUILD_LOG.md` for verification and evidence
details.

The Phase 03 fixture repair run measured 10/10 original failures, 4/4 controls, and 9/9 boundaries
passing; the good candidate reached `ready_for_review` and the deliberately bad candidate was
rejected. The good candidate is not fully verified because its expected test behavior change and
unavailable SonarQube/Vortex evidence require human review.

## Architecture

The strict TypeScript npm workspaces separate domain contracts, durable SQLite storage, sponsor integrations, Omega agents and orchestration, and the worker/CLI applications. SQLite uses WAL, `synchronous=FULL`, foreign keys, versioned migrations, durable leases, and operation journaling. Interrupted external operations remain ambiguous until reconciled rather than being automatically retried.

The `fixture_test` and `recorded_replay` execution modes use deterministic providers; only `live`
routes to a configured model provider. The experiment fixture uses owned child processes and
durable evidence. Recorded replay does not execute a fixture; experimental replay creates a new
attempt from pinned configuration. Process-level SIGKILL tests cover worker checkpoint and
experiment recovery.

Run `npm test`, `npm run test:integration`, and `npm run test:recovery` for the test suites.
