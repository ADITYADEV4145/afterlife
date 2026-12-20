# Demo runbook

For the Observatory demo, start the loopback API against the isolated fixture store and select the fixture campaign. Review the exact signalable worker set in Agent Survival before confirming. Check the persisted receipt in Blackout before reporting recovery. SAMPLE is read-only.

This runbook lists commands exposed by `apps/cli/src/bin.ts`. The top-level list was checked with `node --import tsx apps/cli/src/bin.ts --help`; the command forms below match the usage strings and option parsing in that file. Commands are examples only: no campaign, experiment, repair, LOKI matrix, universe run, or provider operation was started while writing these docs.

## Evidence labels

| Label             | Use it for                                                                                      | Do not describe it as                             |
| ----------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `LIVE`            | Explicit workflows that use configured real model/provider integrations.                        | Fixture or replay evidence.                       |
| `FIXTURE_TEST`    | Local deterministic checkout fixtures, supervisor fixture workers, and LOKI fixture candidates. | A live application result.                        |
| `RECORDED_REPLAY` | A workflow consuming saved responses without a new live provider request.                       | A new live provider call.                         |
| `SAMPLE`          | The illustrative web-only `?sample=1` view.                                                     | A run, experiment, campaign, or recovery receipt. |

The labels remain distinct in output and reports. A supervisor campaign may have a top-level mode and a role-specific run mode; `experiment_campaign` workers always use `FIXTURE_TEST`. The CLI prints that role-specific mode when it differs from the campaign mode.

## Local fixture evidence

From the repository root, inspect the command list and prepare a deterministic fixture plan:

```bash
npm run dev -- --help
npm run dev -- plan checkout --variant reference --seed 42 --json
npm run dev -- experiment checkout --variant seeded_teaching --run-id <run-id> --json
npm run dev -- matrix <run-id> --json --output ./evidence/fixture-test/matrix.json
npm run dev -- failures <run-id> --json --output ./evidence/fixture-test/failures.json
npm run dev -- replay <experiment-id>
npm run dev -- evidence <experiment-id> --output ./evidence/fixture-test
```

`plan checkout` creates a plan, while `experiment checkout` executes a fixture campaign and returns its persisted report. The matrix, failures, replay, and evidence commands read the specified persisted records. Their expected evidence label is `FIXTURE_TEST`; a plan alone is not a measured campaign.

## Supervised fixture campaign

The following form was used for the recorded short fixture campaign; its values are from [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md) and the campaign database cited there:

```bash
npm run dev -- campaign start --duration 90s --mode fixture_test --seed 7 --interrupt-probability 1 --max-interruptions 2
npm run dev -- campaign status <campaign-id> --json
npm run dev -- campaign verify <campaign-id> --json
npm run dev -- campaign export <campaign-id>
npm run dev -- campaign report <campaign-id>
```

Expected label: `FIXTURE_TEST`. `campaign verify` evaluates stored evidence; `campaign report` renders the persisted report. The command block is documentation and does not authorize a new campaign.

## Repair and LOKI

```bash
npm run dev -- repair start <source-run-id> --mode fixture_test --workspace .
npm run dev -- repair inspect <task-id-or-run-id> --json --workspace .
npm run dev -- repair export <task-id-or-run-id> --workspace .
npm run dev -- repair history <run-or-task-id> --json
npm run dev -- loki run --json
npm run dev -- loki report <run-id> --json
```

`repair start` accepts `live`, `fixture_test`, or `recorded_replay`; the shown command is fixture-only and expects a completed source campaign. A `LIVE` repair requires explicit authorization and configured provider credentials. `loki run` is fixture-only. Until its detection matrix has actually been built, `loki report` must show `not_run`, not inferred detection results.

## Parallel universes

```bash
npm run dev -- universes run <experiment-run-id> --boundary after_payment_commit --variant seeded_teaching --json
npm run dev -- universes show <comparison-run-id> --json
```

Both commands operate on fixture evidence; the comparison run is labeled `FIXTURE_TEST`. The source must be a completed fixture checkout experiment. No `universes run` was executed for this documentation task.

## Replay sample

Open the web application's explicit `?sample=1` view for the `SAMPLE` label. It is illustrative UI data only; it must not be cited as a provider operation, `FIXTURE_TEST`, `RECORDED_REPLAY`, or recovery evidence. The sample path does not start work.
## Dispatch demo

1. Run `npm ci`, `npm run typecheck` and `npm run dev -w @afterlife/web`.
2. Open `http://127.0.0.1:3000/?sample=1&view=report` and review the SAMPLE FIXTURE source marker, priority action, outcome counts and execution line. Export JSON to inspect measurement references.
3. Open Dispatch, change its privacy and device controls, and inspect the output before copying. The send test is preview-only and will not contact a recipient.
4. Preview and download public SVGs in Social, Square, Portrait or Story layouts. The public image does not contain run IDs, repository or incident descriptions.
5. For recorded local fixture evidence, use the [dashboard setup in README](../README.md) with an existing fixture database. Do not represent sample screenshots or fixture records as live delivery or sponsor results.
