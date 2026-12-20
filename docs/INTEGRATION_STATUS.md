# Dispatch integration status

| Channel               | Implemented path                                             | Live verification                                                                            |
| --------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Slack                 | Incoming webhook Block Kit request and plain-text fallback   | Unverified                                                                                   |
| Discord               | Incoming webhook embed without mentions                      | Unverified                                                                                   |
| WhatsApp              | Business Cloud API approved-template request adapter         | Unverified; requires a configured Business phone, authorized recipient and approved template |
| Email                 | Injected transport boundary and private React Email download | Unverified; no Dispatch SMTP transport configured                                            |
| Apple Messages        | Manual copy-and-paste                                        | No native delivery confirmation                                                              |
| Browser notifications | On-page preview only                                         | Native notification delivery not implemented                                                 |
| Voice                 | Local device speech when an English voice is installed       | Cloud voice not invoked or verified                                                          |
| Images                | Local SVG preview/download in four sizes                     | No publishing integration                                                                    |

The dashboard has no server-side destination configuration, scheduler or provider callbacks. No provider delivery was attempted. See [legacy CLI notification settings](notifications.md) for the separate existing transports.

Request references: [Slack incoming webhooks](https://api.slack.com/messaging/webhooks), [Discord webhooks](https://discord.com/developers/docs/resources/webhook), and [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/). No new dependencies were added. Installed versions used by the repository are Omega SDK 1.3.0 and React Email Render 2.3.2. See [sponsor integrations](sponsor-integrations.md) for the existing Tirion and SonarQube contracts.
