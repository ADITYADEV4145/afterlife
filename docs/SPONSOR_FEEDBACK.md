# Sponsor feedback — AFTERLIFE (Night Shift)

Every item below names its evidence. Categories are kept separate on purpose: an AFTERLIFE mistake is never reported as a provider defect.

## Confirmed observations (directly measured)
- Tirion 0.4.0.980: `--format result-json` reports `model_steps` as an integer count, not an array (probe sessions sess_f22b4038695ef28a, sess_f0e79270c63ba89d; tirion-probe 2026-12-20).
- Tirion build mode with `--max-model-requests 1` performs the write tool call and then ends `outcome {status: incomplete, reason: step_limit}` with exit 1 even though `had_tool_successes: true`. The same task with budget 12 and an explicit stop instruction ended `completed`/`success` in 2 model steps.
- Tirion build mode with `--deny-tool shell` and no stop instruction kept calling tools (7 calls, 1 denial) until step_limit at budget 6.
- Gemini 3.5 Flash-Lite through Tirion generated a placeholder regression test (`expect(true).toBe(true)`) when it had no harness to drive the fixture (live run 51f2838c, session sess_400628f20f2e7983). ARGUS rejected it because the test passed on the defective baseline.
- Omega durable checkpoints restored completed nodes after SIGKILL in AFTERLIFE recovery tests (tests/recovery/*). Resumed workers skipped completed steps (recovery receipts).

## Application defects (AFTERLIFE's own fixtures — seeded, not discovered)
- checkout `seeded_teaching` keys payment/order/inventory/confirmation idempotency by requestId instead of intentId (fixtures/checkout/src/process.ts). It is seeded for teaching; it is not a discovered defect.

## Integration mistakes (AFTERLIFE's fault)
- PHOENIX was not given numbered source lines or the list of allowed evidence references, so live runs 1–3 cited lines inaccurately and were correctly rejected (fixed in 8348276, 03fb1f5, afcfa3d).
- AFTERLIFE hard-coded a Tirion request budget of 1 (fixed in 909fe23).
- AFTERLIFE parsed `model_steps` as an array, so modelRequests was always 0 (fixed in 909fe23).
- The repair Vitest config targets `fixtures/checkout/src/repair-idempotency.regression.test.ts`, a file that exists only in candidate workspaces. Run in the base checkout, it reports "No test files found". There is also no root `test:repair` script (/home/ubuntu/baseline/SUMMARY.md, 2026-12-20).
- The SonarQube candidate project key pointed to a deleted project (`afterlive-candidate`). The replacement `ADITYADEV4145_afterlife-candidate` has not been created yet, so no candidate repair can reach VERIFIED.
- The supervisor's first fixture campaign (a37688b7, FIXTURE_TEST, 90 s, seed 7) recovered both SIGKILL interruptions with 0 repeated and 0 lost work. Recovery took 32,706 ms for one interruption, because the resumed worker waited for the dead worker's 30 s lease to expire. That wait is an AFTERLIFE design choice; supervisor-confirmed lease revocation was added afterwards and has not been measured yet.

## Provider limitations (outside sponsor control or documented quotas)
- Gemini free-tier daily quota was exhausted on 2026-12-19, which stopped Tirion-driven development and a live run at CHAOS ("quota exhausted"). The quota reset by 2026-12-20, and Flash-Lite then returned HTTP 200.
- OpenRouter account with $0 credit: paid models return 402. The key's spending cap is not a balance.

## Unverified hypotheses
- Larger models may write a valid regression test without a harness. Not tested, because no paid credit is available.
- Whether Tirion should treat `step_limit` with successful writes as a distinct, non-failure exit class. This is only a suggestion.
