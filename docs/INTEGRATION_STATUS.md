# Integration status

## Observatory

Observatory uses the shared contracts for campaigns, repair history, universe comparisons and replay bundles. The Agent Survival and Blackout kill control requires affirmative local-demo health, worker preview, explicit acknowledgment and the typed campaign ID. HTTP 202 acknowledges enqueueing only; HTTP 409 invalidates the preview. Before signaling, the supervisor rechecks the confirmed worker set. SAMPLE cannot submit commands.

Observatory merged Phase 01 tip `eb74aee`. In local fixture campaign `4ba0e08d-54bf-47a5-8f4b-353cd0b9b344`, typed confirmation returned 202 for command `00b1e647-2e7c-4201-a5c1-cd22bcd3afcb` and an old preview returned 409. The supervisor recorded SIGKILL during attempt 2 at `after_order_persist`. The replacement resumed with fencing token 2 after token 1, skipped seven completed cases, and finished eight remaining cases. Receipt `5510d3ac-2c6d-464a-934c-5bd74ff706ef` recorded `completed`; all 15 cases were completed.

## Accepted feature integration

The documentation base is the accepted integration commit `2dfab220e13325cbcf589982a4658d04202f29c6` on `devin/1797790000-phase01-integration`, created from `origin/main` at `4985598`. That commit contains the parallel-universe feature and the previously accepted supervisor and LOKI branches. Its recorded diff against `origin/main` is 71 files, 10,846 insertions, and 172 deletions; the parallel-universe commit itself is 14 files, 1,740 insertions, and 3 deletions (`git diff --stat origin/main...HEAD` and the commit diff at the accepted integration tip).

The required merge order was preserved: supervisor first, LOKI second. Both were merged as merge commits, without rebase or force-push. LOKI's recorded integration merge short SHA is `b270665`.

## Conflict resolution

The LOKI merge conflicted in:

- `apps/api/package.json`
- `apps/api/src/server.test.ts`
- `apps/api/tsconfig.json`
- `apps/cli/src/bin.ts`
- `package-lock.json`

The resolutions retained the supervisor and LOKI behavior together. In particular, API dependencies and tests from both branches were preserved; the CLI kept both campaign/supervisor and LOKI command wiring; and package-lock retained the combined workspace dependencies. Related changes in `apps/api/src/server.ts`, `packages/dashboard-contract`, and `docs/dashboard-api-contract.md` were merged while preserving both feature contracts.

## Branch ancestry and accepted tips

| Branch                                 | Accepted tip                               | Scope                                                                  |
| -------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------- |
| `devin/1797765000-phoenix-citations`   | `38a58317e40d02ba84ad4e2f9c9fd4f831eab8f5` | PHOENIX citation validation and protected fixture harness.             |
| `devin/1797766800-supervisor-campaign` | `1ba3080245598dd2740b7c7c1f1ba305d5eb2c99` | Supervisor campaign, worker interruption/recovery, and local-demo API. |
| `devin/1797780000-loki-repair-states`  | `737d217e0c9ca6571f4e7e5ac9e612daf65cbd6a` | LOKI mutant matrix plus repair lifecycle/history.                      |
| `devin/1797790000-phase01-integration` | `2dfab220e13325cbcf589982a4658d04202f29c6` | Accepted merge integration and parallel-universe feature.              |

The original documentation-only commit on the Phase 01 integration branch was separate from its accepted feature commit. The later Dispatch and public-launch merges added their own implementation and evidence documentation. See [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md) for evidence classifications and [VERIFICATION_MATRIX.md](VERIFICATION_MATRIX.md) for the scope of recorded checks.

## Dispatch

| Channel               | Implemented path                                                                | Live verification                                                             |
| --------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Slack                 | Scheduled incoming-webhook Block Kit with plain-text fallback                   | Unverified; acceptance only, no recipient webhook                             |
| Discord               | Scheduled incoming-webhook embed without mentions                               | Unverified; acceptance only, no recipient webhook                             |
| WhatsApp              | Scheduled approved template and signed status webhook                           | Unverified; app, approved template, authorized recipient and ingress required |
| Email                 | Scheduled SMTP submission or private React Email download                       | Unverified; SMTP acceptance only                                              |
| Apple Messages        | Manual copy-and-paste                                                           | No native delivery confirmation                                               |
| Browser notifications | On-page Notification API opt-in or an in-app notice                             | No background push, service worker, or off-device delivery                    |
| Voice                 | Device speech or explicit ElevenLabs generation, transcript and in-memory cache | ElevenLabs **unverified**; tested only with a transport double                |
| Images                | Local SVG preview/download in four sizes                                        | No publishing integration                                                     |

No provider delivery or live cloud synthesis was attempted. See the [Dispatch runbook](dispatch.md) for the scheduler and callback setup and [legacy CLI notification settings](notifications.md) for the separate existing transports.

Request references: [Slack incoming webhooks](https://api.slack.com/messaging/webhooks), [Discord webhooks](https://discord.com/developers/docs/resources/webhook), [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/), and [ElevenLabs TTS conversion](https://elevenlabs.io/docs/api-reference/text-to-speech/convert). No new external dependencies were added. Installed versions used by the repository are Omega SDK 1.3.0 and React Email Render 2.3.2. See [sponsor integrations](sponsor-integrations.md) for the existing Tirion and SonarQube contracts.

## Public launch integration boundaries

| Integration                                                                    | Launch behavior                                                                                                                                                                                               | Verification                                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Future AGI Omega](https://github.com/future-agi/omega)                        | Existing `@future-agi/omega-core`, `omega-sdk`, and `omega-memory` packages remain pinned at 1.3.0. The deterministic fixture workflow uses the repository runner; the public browser does not contact Omega. | Local fixture capture only; no live model session or new worker-recovery measurement. |
| Tirion                                                                         | The existing guarded [adapter](sponsor-integrations.md) remains in place. The public replay uses a checked-in fixture patch, not a new Tirion invocation.                                                     | Live generation unverified.                                                           |
| [SonarQube](https://sonarcloud.io/project/overview?id=ADITYADEV4145_afterlife) | The public recording reports the status returned by its report. Missing quality evidence is not a pass.                                                                                                       | Not checked with credentials; no claim about the main gate.                           |
| Share Studio and platform composers                                            | LinkedIn share and X intent are available only after explicit review of a non-SAMPLE draft. Nothing publishes automatically.                                                                                  | No credentials, API publishing, automated sends, or live composer workflow were used. |

The public site is a static workspace and its replay uses saved fixture records; it makes no live
model or provider request. Public report text is allowlisted. No generated briefing, voice delivery,
or notification was made for the launch. Official event context: [Night Shift](https://www.wemakedevs.org/hackathons/nightshift),
[rules](https://www.wemakedevs.org/hackathons/nightshift/rules), and
[resources](https://www.wemakedevs.org/hackathons/nightshift/resources).
