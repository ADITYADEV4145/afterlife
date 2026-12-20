# Known limitations

## Observatory

- Persisted runs may lack repair history or replay bundles. Recorded operations do not provide intermediate business snapshots.
- The Execution Signal uses retained event timestamps; it does not infer complete durations from point observations. Related events require recorded common evidence.
- Local fixture recovery does not verify live sponsor execution or sustained-load performance.
- The verified post-kill recovery covered one worker and one abandoned fixture attempt; it does not establish recovery after the configured worker-loss limit is exhausted. The live browser test requires an isolated campaign and remains skipped in unseeded runs.

These limitations preserve the difference between an application defect, an integration defect, a provider limitation, and missing evidence. The underlying observations are copied with their citations in [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).

## Live repair observations

- Live PHOENIX runs `1–3` were rejected by citation validation. The evidence tool originally provided unnumbered source and did not tell PHOENIX which evidence-reference forms were accepted; the correction is covered by citation tests, but passing unit tests do not retroactively change those recorded failures. Source: [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).
- Run `4`: PHOENIX passed, then Tirion stopped at `step_limit` because the repair engine limited it to one model request. The budget and adapter parsing fixes are recorded in [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).
- Run `5`: Tirion completed two regression-test generations, but one generated a placeholder assertion; ARGUS refused it because it passed on the defective baseline. The second attempt was rejected for stray files. Source: [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).
- The accepted harness fix `38a5831` has not been run live. The harness and prompt tests do not establish live Tirion generation quality; source: [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).
- Gemini free-tier quota was exhausted on the earlier date recorded in the feedback file. OpenRouter has `$0` credit and paid-model calls return `402`; neither is evidence about candidate behavior. Source: [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).
- The SonarQube main project `ADITYADEV4145_afterlife` gate is OK on main `4985598`. The candidate project `ADITYADEV4145_afterlife-candidate` does not exist yet and is blocked on user setup; the main project gate cannot substitute for a candidate project gate. Source: [SPONSOR_FEEDBACK.md](SPONSOR_FEEDBACK.md).

## Fixture and campaign boundaries

- `seeded_teaching` intentionally keys checkout effects by request ID. This is an educational seeded behavior in `fixtures/checkout/src/process.ts`, not a defect discovered in a real application.
- The supervisor campaign `a37688b7-918b-4d09-9db7-073761141c92` is a completed `FIXTURE_TEST` campaign with two scheduled SIGKILL interruptions; both recovered, with zero repeated completed work and zero lost work in `/home/ubuntu/repos/afterlife-supervisor/.afterlife/supervisor-campaign/campaign.sqlite`. The recorded durations were 32,706 ms and 31,517 ms. Those timings include lease-expiry waits; supervisor-confirmed fast revocation was added afterward and has not been measured.
- The six-hour campaign has not been run; it is waiting for user authorization.
- The LOKI detection matrix has not been run. Reports correctly keep its detection measurements at `not_run` until measured.
- No fixture scenario was run through `universes run` for the accepted integration. Its output has unit-test evidence only.
- The current experiment engine targets the registered checkout fixture. It is not a generic fault injector for arbitrary applications; see [experiment-engine.md](experiment-engine.md).

## Repository and test tooling

- The repair Vitest config points to `fixtures/checkout/src/repair-idempotency.regression.test.ts`, which is present only in candidate workspaces. The base checkout reports “No test files found,” and there is no root `test:repair` script; see `/home/ubuntu/baseline/SUMMARY.md`.
- The dashboard changes in the accepted integration were not visually rendered or screenshot-verified.
- A missing SonarQube or Vortex result is unavailable evidence, not a quality pass. The accepted fixture repair record remained `fullyVerified: false`; see [acceptance.md](acceptance.md) and [verification-policy.md](verification-policy.md).

## Dispatch

- Dispatch projects current persisted checkout/run evidence and does not reimplement supervisor or campaign APIs; those capabilities are supplied by Observatory.
- Active execution time, complete interruption totals, campaign spend and end-to-end verification duration are not measured by the Dispatch projection. Coverage gaps stay visible rather than becoming zero.
- A candidate marked ready for review is not necessarily independently verified, merged or deployed. The report cannot certify success without mandatory evidence.
- Dashboard delivery preferences are local drafts; the scheduler is configured separately on the host. Share URLs resolve only through the loopback API. TEAM and PUBLIC links are bearer links, and revocation cannot retract a downloaded copy.
- Provider adapters preserve uncertainty after a network failure. Acceptance never implies receipt. The system cannot automatically reconcile providers that do not offer confirmation.
- Browser notifications require opt-in and are on-page only. Apple Messages sharing is manual. ElevenLabs is unverified and is not called unless a configured operator explicitly requests cloud audio. No live model, Tirion, sponsor-quality or external messaging run was made for the Dispatch change.

## Public site and Share Studio

- The public replay is a bounded synthetic checkout observation, not live traffic, a benchmark,
  or evidence that all workloads preserve business state. Playback time is not runtime. A passing
  fixture comparison does not certify a production repair; quality-gate and sponsor status remain
  separate.
- The landing uses a recorded Morning Report extract, not a synthesized audio briefing. Voice and
  video exports are unimplemented in these launch surfaces.
- Share Studio can select the one Morning Report exposed by the existing API for a run. It cannot
  invent missing recovery or candidate snapshots; these display as **Not reported**. Local preview
  approval is not a server-side editorial approval or scheduling workflow.
- Share Studio does not verify ownership of optional X handles. Confirm them manually before
  including them. SAMPLE composers are disabled. LinkedIn's composer accepts the public repository
  URL; paste the independently copied caption yourself.
- The PR #4 launch changes did not modify the supervisor, LOKI, repair lifecycle/history, or
  parallel-universe APIs; those capabilities are included here through the Observatory integration.
  No deployment to hosting was performed for this combined branch.
