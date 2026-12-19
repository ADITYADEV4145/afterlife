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

Fixture runs use deterministic local responses and do not call external providers. For live runs, configure `GOOGLE_API_KEY`; SonarQube and Tirion checks are optional integrations. Candidate repair is disabled by default and can be explicitly enabled with `AFTERLIFE_ALLOW_TIRION_REPAIR=true`; only use it with a disposable workspace.

The included checkout sample at `fixtures/sample-app/state.json` is a harmless deterministic artifact. Phase 01 does not execute or interrupt arbitrary application code; full failure experimentation is a later phase.

## CLI

| Command                                                                              | Purpose                                                                                      |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `npm run dev -- doctor --json`                                                       | Check runtime, Omega provider registration, Tirion, Vortex, SonarQube, and storage readiness |
| `npm run dev -- init --workspace <path>`                                             | Initialize project metadata and durable storage                                              |
| `npm run dev -- run --mode <live\|fixture_test\|recorded_replay> --workspace <path>` | Start a resilience workflow                                                                  |
| `npm run dev -- status <run-id>`                                                     | Show run status, checkpoints, and external operations                                        |
| `npm run dev -- resume <run-id>`                                                     | Resume from the latest durable workflow checkpoint                                           |
| `npm run dev -- events <run-id>`                                                     | List sanitized run events                                                                    |
| `npm run dev -- inspect <run-id>`                                                    | Inspect the result artifact, checkpoints, and evidence references                            |
| `npm run dev -- export <run-id>`                                                     | Export run events as JSONL                                                                   |
| `npm run dev -- cancel <run-id>`                                                     | Request cancellation of a running workflow                                                   |

Use `--json` for machine-readable output. `--replay-file` supplies a JSON array of recorded response strings for `recorded_replay`.

## Phase 01 status

Local verification passed. The single live attempt stopped at CHAOS after Gemini returned `RESOURCE_EXHAUSTED`; the four-agent live run did not complete and was not retried. Phase 01 uses a static sample and does not execute or interrupt arbitrary application code. See `STATUS.md` and `docs/BUILD_LOG.md` for verification and authorship details.

## Architecture

The strict TypeScript npm workspaces separate domain contracts, durable SQLite storage, sponsor integrations, Omega agents and orchestration, and the worker/CLI applications. SQLite uses WAL, `synchronous=FULL`, foreign keys, versioned migrations, durable leases, and operation journaling. Interrupted external operations remain ambiguous until reconciled rather than being automatically retried.

The `fixture_test` and `recorded_replay` execution modes use deterministic providers; only `live` routes to a configured model provider. An implemented process-level SIGKILL test covers worker checkpoint recovery.

Run `npm test`, `npm run test:integration`, and `npm run test:recovery` for the test suites.
