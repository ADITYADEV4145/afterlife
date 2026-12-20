# Launch demo runbook

## Public replay

Run `npm ci --ignore-scripts` and `npm run dev -w @afterlife/site` from the repository root.
Open the URL that Vite prints and choose **Try the demo**. Pause or resume, jump to the
interruption, switch versions, and restart. **Inspect evidence** shows ordered events,
experiment/attempt IDs and the source digests. **Read a morning report** opens the captured
report extract. Playback is paced for readability, not a measurement.

## Provenance and reproduction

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

## Share Studio

Run `npm run dev -w @afterlife/web` and open
`http://127.0.0.1:3000/?view=share-studio&sample=1` for a dashboard-only **SAMPLE** preview.
For persisted evidence, run the loopback API and select a completed campaign in the dashboard.
Choose the report, template, platform and aspect ratio; review the image and copy before enabling
downloads. No external transmission is needed. Platform composers are unavailable for SAMPLE.
The live model, voice, and publication workflows are not part of the demo.
