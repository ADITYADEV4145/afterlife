# Dashboard Dispatch API & Export Contract

This document specifies the Dispatch module contract supporting internal engineering previews, Slack/Discord digests, public redacted digests based explicitly on allowlisted numeric counts, X & LinkedIn social drafts, downloadable SVG social cards, and honest unconfigured voice/whatsapp channel statuses.

## Endpoints / Contract Types
- `report`: Report | null
- `isSample`: boolean
- `mode`: ExecutionMode (`live`, `fixture_test`, `recorded_replay`)

## Redaction Guarantee
Public outputs and digests strictly omit internal IDs, timestamps, raw text fragments, evidence items, and artifact references. Nullable values are never represented as zero without measurement. All exports prefix fixture or replay indicators where applicable.
