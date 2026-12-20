# Integration status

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
