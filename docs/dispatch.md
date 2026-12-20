# Dispatch operations

## Scheduled delivery

Run `afterlife dispatch run-due` periodically (for example once per minute with cron or a system timer) after authorizing the recipients and configuring the host environment. From the workspace, use `npm run dev -- dispatch run-due --json` after building. Use the same `AFTERLIFE_DB_PATH` and artifact directory as the dashboard API. The command exits after a single pass; it does not start a daemon. No destinations or triggers are enabled by default. Preferences in the dashboard are preview drafts, not host settings.

Set `AFTERLIFE_DISPATCH_DESTINATIONS` to a JSON array. Example shape (use your own opaque project and destination IDs, and set `since` to your authorization start time):

```json
[
  {
    "id": "engineering-room",
    "channel": "slack",
    "projectId": "project-id",
    "privacy": "TEAM",
    "timezone": "America/New_York",
    "quietHours": { "start": "22:00", "end": "07:00" },
    "morning": "08:00",
    "since": "2026-12-20T00:00:00Z",
    "triggers": [
      "completion",
      "morning",
      "critical_incident",
      "recovery_failure",
      "repair_review",
      "weekly"
    ],
    "criticalInvariants": ["I1"]
  }
]
```

- Configure at most one destination per channel: `slack`, `discord`, `whatsapp` or `email`. Use a new destination ID if the recipient, project or privacy scope changes; old queue entries contain the previously rendered message.
- Slack and Discord use `AFTERLIFE_DISPATCH_SLACK_WEBHOOK` and `AFTERLIFE_DISPATCH_DISCORD_WEBHOOK`. WhatsApp needs `AFTERLIFE_DISPATCH_WHATSAPP_TOKEN`, `AFTERLIFE_DISPATCH_WHATSAPP_PHONE_ID`, `AFTERLIFE_DISPATCH_WHATSAPP_RECIPIENT` and `AFTERLIFE_DISPATCH_WHATSAPP_TEMPLATE`. Email uses implicit TLS via `AFTERLIFE_DISPATCH_SMTP_URL`, plus `AFTERLIFE_DISPATCH_EMAIL_FROM` and `AFTERLIFE_DISPATCH_EMAIL_TO`.
- Event triggers enqueue once per handover and purpose. A LIVE repair linked to a fixture is eligible on its own evidence; the source fixture stays excluded. Current persisted incidents are unclassified unless an operator names a critical invariant. Morning picks the latest eligible completed handover from today or yesterday at/after the configured local time. Weekly summarizes completed handovers from the previous local Monday–Sunday window, once per week. No sample, fixture, or recorded replay can enter the external outbox.
- Quiet hours take precedence and support overnight windows. A skipped civil time becomes eligible at the next valid local time; a repeated time cannot create a second scheduled delivery. Rate limits defer the destination; ambiguous attempts are not resent. A successful HTTP or SMTP request is only acceptance.

### WhatsApp callbacks

The loopback callback is `/api/v1/dispatch/whatsapp-webhook`. Set `AFTERLIFE_DISPATCH_WHATSAPP_APP_SECRET` and `AFTERLIFE_DISPATCH_WHATSAPP_VERIFY_TOKEN` on the API. POST requests require Meta's HMAC-SHA256 over the raw bytes. `sent` confirms acceptance, `delivered` and `read` confirm delivery, and `failed` records failure. Meta cannot reach localhost: an operator-controlled ingress would have to forward **only this endpoint**, retain the raw body/signature and target the API with a loopback Host. Do not expose the rest of the dashboard. No ingress or subscription was deployed or live-tested.

## Local sharing, notifications, and voice

Use Dispatch to create a 1-hour to 7-day snapshot from stored evidence. PRIVATE also requires the issuing browser's HttpOnly owner cookie; TEAM is a bearer link for the summary and next action; PUBLIC is a bearer link with only allowlisted aggregates and fixed labels. Copy the URL when it is issued. Reopening Dispatch in the issuing browser lists visibility and expiry for all its active links and lets you revoke them, but it does not recover their URLs. Invalid, expired and revoked links return 404. Links stay on the local API—there is no hosted sharing service or Team authentication. Keep snapshots and copied URLs within their intended audience.

Browser notifications are opt-in and appear for completed LIVE reports seen in Dispatch while it is open. The fallback is an in-app notice. Mobile browsers that require a service worker may use only the fallback. No background push is registered.

ElevenLabs uses the API host's `ELEVENLABS_API_KEY` and optional `AFTERLIFE_ELEVENLABS_VOICE_ID`. Only the explicit **Generate cloud audio** action sends a privacy-filtered transcript to the provider. About 15-, 30- or 60-second scripts are available; playback length depends on the voice. Successful audio is cached in memory by voice/model/script digest and cleared when the server restarts. Device speech uses a locally installed English voice, with a readable transcript if unavailable.
