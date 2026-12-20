# Report notifications

AFTERLIFE can render a run report for Slack, Discord, Twilio WhatsApp, macOS iMessage, or SMTP
email. Reports are assembled from the run and the Phase 2/3 records in the local SQLite store.
The report always starts with the run's execution mode and ID, including when the `summary` section
is filtered out. `fixture_test` and `recorded_replay` output is labeled as such and is never described
as live execution.

## Configuration

Copy `afterlife.notify.example.json` to `afterlife.notify.json` and enable only the channels you
intend to use. The file is strict JSON and validated with Zod. Set `AFTERLIFE_NOTIFY_CONFIG` to
override the default path; relative overrides resolve from the workspace root. `notify channels`
prints readiness and masked recipient identifiers.

Secrets are supplied only through environment variables. Config values such as `webhookUrlEnv`,
`accountSidEnv`, `authTokenEnv`, and `smtpUrlEnv` are environment-variable **names**, not secret
values. The example file keeps all channels disabled and contains only `.test` recipients. Never
put webhook URLs, Twilio credentials, SMTP URLs, or passwords in the config file. The same
environment variable names are listed with empty values in `.env.example`.

Each channel can set:

- `enabled` to opt in to delivery.
- `report.sections` to select any subset of `summary`, `stats`, `top_incident`, `repairs`,
  `recovery`, `quality`, `needs_you`, `evidence`, and `limitations`.
- `report.itemLimits` for the `topIncident`, `repairs`, `recovery`, `quality`, `needsYou`,
  `evidence`, and `limitations` lists.
- `report.title`, `report.timezone`, and an optional `report.dashboardUrl`.
- `report.sendWhen`: `always`, `violations`, `needs_human`, or `repairs_verified`.

The digest includes run status and mode; Phase 2 campaign totals and its top failure group; Phase 3
repair candidates and persisted verdicts; application and worker recovery receipts; SonarQube and
Vortex quality statuses; items requiring a human; evidence references; and explicit limitations.
Missing quality evidence is described as missing or unavailable and is not treated as a pass.
`sendWhen` is evaluated against these persisted facts before a delivery row is created.

## Commands

```bash
npm run dev -- notify channels --json
npm run dev -- notify <run-id> --dry-run
npm run dev -- notify <run-id> --json
npm run dev -- run --workspace . --mode fixture_test --notify --json
```

`--dry-run` renders each enabled channel's message but does not require credentials, contact a
provider, or change delivery state. Rendered output includes execution mode and masked recipients.
Real sends require the corresponding environment variables. Slack and Discord use incoming
webhooks; WhatsApp uses Twilio's HTTPS REST endpoint; SMTP uses Nodemailer. iMessage launches
`osascript` with an argument array, `shell: false`, and a trusted child `PATH`; it is unavailable
outside macOS.

Email supports implicit TLS only. Set `SMTP_URL` to an `smtps://` URL on port 465, for example
`smtps://user%40gmail.com:app-password@smtp.gmail.com:465`; `smtp://` URLs are rejected.

## Delivery safety

Delivery rows are keyed by `(runId, channelId, reportDigest)` and durably transition from `sending`
to `sent` or `failed`. A `sent` or `failed` key is not automatically sent again. If the process
stops after creating a `sending` row, a later attempt reports an ambiguous delivery requiring human
review; it does not retry the external side effect. Check the provider before taking any manual
action. The connector makes a single attempt per recipient and does not automatically retry a
transport error.

Recipient identifiers are masked in readiness output, CLI delivery results, and persisted delivery
records. Provider URLs, credentials, recipient addresses, and transport error details are not
written to logs or the delivery journal.
