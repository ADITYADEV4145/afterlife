# Verification matrix

## Observatory

Observatory is covered by the mock and real API Playwright suites in `@afterlife/web`. The live fixture kill scenario requires an isolated, running supervisor and does not run against SAMPLE.

This matrix records the scope of evidence available for the accepted integration. A passing unit test verifies its assertion, not an unexecuted live workflow, fixture campaign, visual state, or external quality gate. The classification for each major feature is maintained in [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md).

## Recorded checks

| Check                        | Recorded result                                                                                                                                                       | What it establishes                                                                                                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`          | Passed at accepted integration tip `2dfab220e13325cbcf589982a4658d04202f29c6`.                                                                                        | TypeScript checks for the root/API workspace and web workspace.                                                                                                                        |
| `npm run lint`               | Passed at accepted integration tip `2dfab220e13325cbcf589982a4658d04202f29c6`; an unused `interruptedAt` assignment was removed before the passing rerun.             | Static lint only.                                                                                                                                                                      |
| `npm run format:check`       | Passed at accepted integration tip `2dfab220e13325cbcf589982a4658d04202f29c6`.                                                                                        | Formatting only.                                                                                                                                                                       |
| `npm test`                   | Passed: 38 files and 225 tests at accepted integration tip `2dfab220e13325cbcf589982a4658d04202f29c6`.                                                                | Root unit-test configuration only; it does not claim that integration or recovery suites ran in that check.                                                                            |
| Supervisor campaign database | Campaign `a37688b7-918b-4d09-9db7-073761141c92` completed in `fixture_test`; both recorded interruptions recovered, with no repeated completed work and no lost work. | The observations stored in `/home/ubuntu/repos/afterlife-supervisor/.afterlife/supervisor-campaign/campaign.sqlite`; they predate fast lease revocation and do not verify its latency. |
| Baseline matrix              | The result counts and missing repair test-file limitation are recorded in `/home/ubuntu/baseline/SUMMARY.md`.                                                         | The summary belongs to baseline commit `49855989d83c32b7a05552e557343470a6777175`, not the later integration tip.                                                                      |

## Test-name citations

The following test names were included in the recorded passing root unit run at the accepted integration tip:

| Area                    | Test file and test name                                                                                                                    | Evidence boundary                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Storage contracts       | `packages/storage/src/index.test.ts` — “supports typed round-trips for projects, runs, checkpoints, and other records with Zod validation” | Storage schema and round-trip assertions.                   |
| Fenced lease revocation | `packages/storage/src/index.test.ts` — “revokes a dead owner lease only with its fence and appends a run event”                            | Store-level fencing behavior.                               |
| Supervisor signals      | `apps/supervisor/src/campaign.test.ts` — “signals every guarded active worker, records per-worker results, and keeps the campaign running” | Unit-level signal/command handling; not a live campaign.    |
| LOKI reporting          | `packages/repair/src/loki.test.ts` — “renders unmeasured stages as not_run until a matrix is built from candidate results”                 | Matrix state stays honestly unmeasured.                     |
| Repair history          | `packages/repair/src/history.test.ts` — “returns ordered lifecycle, checks, PHOENIX review, and bounded Tirion evidence”                   | History projection behavior.                                |
| PHOENIX citations       | `packages/orchestration/src/repair-workflow.test.ts` — “persists the citation review with the filtered analysis”                           | Persisted, filtered citation review behavior.               |
| Parallel universes      | `packages/experiments/src/universes.test.ts` — “compares measured business state with the normal universe snapshot”                        | Hand-built snapshot comparison; no fixture process was run. |
| Universe API            | `apps/api/src/server.test.ts` — “returns the persisted comparison after validating its schema”                                             | API parsing and lookup using persisted test artifacts.      |

## Not established by these checks

- No `universes run` was executed against real fixture scenarios for this delivery.
- No live model or provider call was made for this delivery.
- The LOKI detection matrix remains `not_run` until its matrix workflow is run.
- The dashboard changes were not visually rendered or screenshot-verified.
- The accepted supervisor campaign is a short fixture campaign; it does not establish the behavior of the unrun six-hour campaign.
- Missing candidate SonarQube infrastructure and unavailable model credit remain blockers, not passing checks.

Historical live observations are separately recorded in [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md), and baseline command results are in `/home/ubuntu/baseline/SUMMARY.md`.
 
## Dispatch

The Dispatch device-preview inspection is scoped to the Dispatch views in SAMPLE mode; it does not establish visual verification for Observatory views. No new visual checks were run for this combined branch.

| Check                                               | Expected evidence                                                                                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Canonical handover                                  | Source labels are distinct, measured values carry source references, missing mandatory evidence cannot produce a healthy outcome.                                                                             |
| Public export                                       | Artifact and copy contain only explicitly allowlisted counts and fixed text; internal IDs, repository and narrative do not leak.                                                                              |
| Outbox contract                                     | Fake Slack transport proves acceptance is not confirmed delivery, durable duplicate prevention, local delivery windows across DST, bounded handling of retryable responses and quarantine of ambiguous sends. |
| Scheduler and WhatsApp callback                     | Injected clock checks DST-fold deduplication; a local callback request checks raw-byte signature, receipt matching and status progression.                                                                    |
| Loopback share links                                | Tests cover hashed storage, expiry, owner-only private access and revocation. The persisted-fixture browser test creates, reads and revokes a redacted snapshot.                                              |
| Browser notifications and voice                     | Browser test checks the in-app fallback and transcript; the ElevenLabs adapter uses a transport double for request, audio, cache and failure tests.                                                           |
| Device previews                                     | Desktop and mobile visual inspection in SAMPLE mode.                                                                                                                                                          |
| Provider delivery, cloud voice and sponsor activity | Unverified; no recipients contacted and no provider credentials used.                                                                                                                                         |
| Six-hour campaign and live recovery demonstration   | Not run, per owner request.                                                                                                                                                                                   |

## Public launch branch record

The following preserves the PR #4 matrix's historical base and launch scope; it is not a result
for the combined branch. The launch-scope column records the scope stated by that branch, not a
claim that any check not marked as passed was run.

| Check                                                           | Base `4985598`                                    | Scope on launch branch                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`                                             | Passed                                            | Repository and both frontend workspaces                                                                |
| `npm run lint`                                                  | Passed                                            | Repository                                                                                             |
| `npm run format:check`                                          | Passed                                            | Repository                                                                                             |
| `npm test`                                                      | 148 passed, 26 files                              | Base tests plus replay and public-share projection                                                     |
| `npm run build`                                                 | Passed; existing dashboard bundle warnings        | API, dashboard and public site                                                                         |
| Desktop/mobile browser smoke                                    | Not run at baseline                               | Replay actions and evidence, dashboard sample preview and approval-gated PNG                           |
| Campaign capture                                                | Not applicable to baseline checks                 | Two short local fixture runs, one with the checked-in patch applied; see [provenance](DEMO_RUNBOOK.md) |
| Integration, worker-recovery and long-running acceptance suites | Historical results in [acceptance](acceptance.md) | Not repeated for launch                                                                                |
| Live models, Tirion, quality gate and notification delivery     | No launch verification                            | Not run; no external sends or new credentials                                                          |

The local capture restarted a synthetic **application** process. It is not the separate Omega
worker pull-the-plug demonstration and does not satisfy the six-hour event rule. The dashboard
changes in the accepted Observatory integration were not screenshot-verified, and this combined
merge did not run Playwright or another visual check.
