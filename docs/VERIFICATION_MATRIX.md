# Verification matrix

## Dispatch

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
