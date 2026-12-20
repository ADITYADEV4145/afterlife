# Demo runbook

For the Observatory demo, start the loopback API against the isolated fixture store and select the fixture campaign. Review the exact signalable worker set in Agent Survival before confirming. Check the persisted receipt in Blackout before reporting recovery. SAMPLE is read-only.

This runbook lists commands exposed by `apps/cli/src/bin.ts`. The top-level list was checked with `node --import tsx apps/cli/src/bin.ts --help`; the command forms below match the usage strings and option parsing in that file. Commands are examples only: no campaign, experiment, repair, LOKI matrix, universe run, or provider operation was started while writing these docs.

## Evidence labels

| Label             | Use it for                                                                                         | Do not describe it as                             |
| ----------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `LIVE`            | Explicit workflows that use configured real model/provider integrations.                           | Fixture or replay evidence.                       |
| `FIXTURE_TEST`    | Local deterministic checkout fixtures, supervisor fixture workers, and LOKI fixture candidates.    | A live application result.                        |
| `RECORDED_REPLAY` | A workflow displaying saved responses or captured fixture observations without a new live request. | A new live provider call.                         |
| `SAMPLE`          | The illustrative web-only `?sample=1` view.                                                        | A run, experiment, campaign, or recovery receipt. |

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

## Public site replay and Share Studio

### Public replay

Run `npm ci --ignore-scripts` and `npm run dev -w @afterlife/site` from the repository root.
Open the URL that Vite prints and choose **Try the demo**. Pause or resume, jump to the
interruption, switch versions, and restart. **Inspect evidence** shows ordered events,
experiment/attempt IDs and the source digests. **Read a morning report** opens the captured
report extract. Playback is paced for readability, not a measurement.

### Provenance and reproduction

The [public extract](../apps/site/src/checkout-evidence.json) is a projection of the first
recorded `after_payment_commit` attempt in each of two bounded, local `seeded_teaching` campaigns
with seed 42. The first ran at revision `49855989d83c32b7a05552e557343470a6777175`. The second
ran at that revision in a detached working tree after applying only the checked-in
[fixture candidate patch](../packages/repair/fixtures/seeded-intent-idempotency.patch). Their
fixture revision digests differ as expected. The first campaign used the default repetitions;
the patched campaign used `--repetitions 1`. The comparison is limited to the matching
interruption case; the labels are **RECORDED_REPLAY** of **FIXTURE_TEST**.

For each worktree, with distinct absolute SQLite and artifact paths, use these existing
commands. Use `--repetitions 1` on the patched worktree as above. Your new experiment and
attempt IDs will differ.

```bash
npm run build
npm run dev -- experiment checkout --variant seeded_teaching --seed 42 --json --output ./evidence/campaign.json
npm run dev -- evidence <experiment-id> --output ./evidence
```

Find `<experiment-id>` in the output case whose boundary is `after_payment_commit`. The
evidence command verifies stored artifact digests before exporting. The public extract preserves
event sequence numbers, event types, timestamps, boundary/snapshot labels, source digests, and
snapshot counts of logical intents, successful payments and orders. It excludes request IDs,
payments, environment paths and raw payloads. Evidence digests refer to the original artifacts,
not the public projection. The original campaign's Morning Report was read from
`/api/v1/runs/:id/morning-report` and reduced to public fields.

### Share Studio

Run `npm run dev -w @afterlife/web` and open
`http://127.0.0.1:3000/?view=share-studio&sample=1` for a dashboard-only **SAMPLE** preview.
For persisted evidence, run the loopback API and select a completed campaign in the dashboard.
Choose the report, template, platform and aspect ratio; review the image and copy before enabling
downloads. No external transmission is needed. Platform composers are unavailable for SAMPLE.

## Run the dashboard locally

See the [README local dashboard guide](../README.md#run-the-dashboard-locally) for Node.js
requirements, installation, the `dashboard` and `dashboard:replay` commands, URLs, and credential
boundaries. The replay command reads a fresh temporary copy of the checked-in
[recorded KILL ALL AGENTS evidence](../evidence/recorded/README.md); it does not start a campaign or
enable the supervisor controls.
The live model, voice, and publication workflows are not part of the demo.
