# Workspace visual QA

## Environment and baseline

The dashboard branch contains a React/Vite frontend and a read-only Zod contract fixture server, not the production control plane, database, auth implementation, agent runtime, or deployment. Baseline typecheck and lint exited 0; Vitest: 10 tests in 2 files; Playwright: 7 tests; Vite: 3.62s. Rollup emitted its existing Zod `@__PURE__` annotation notices; the build completed.

## Review passes

1. **Visual consistency:** Compared the v3 shell with the initial v4 renders in light and dark. The first overview capture exposed flex shrink collapsing the execution and attention panels; preserving their intrinsic height made the timeline visible. Reduced duplicate metrics by moving secondary coverage totals into a disclosure and kept the report warm in both themes.
2. **Usability:** Exercised incident search, severity sort/filter, full-page investigation and recorded replay, candidate diff loading and split view, agent inspection, sample campaign configuration gating, receipt details, and provider preview. Playwright verifies a keyboard-opened palette and theme switching; the unavailable WhatsApp preview does not send or claim a delivery.
3. **Restraint and responsive review:** Reviewed desktop and mobile light/dark contact sheets. Removed the always-on destructive styling from recovery, kept mobile navigation in a drawer, and recorded the diff, receipt and command menu as explicit evidence states rather than inferring them from page-load screenshots.

## Evidence

The local directory `~/screenshots/afterlife/v4/` contains 92 PNGs: 23 views or states, each at desktop 1440×900 and mobile 390×844 in dark and light. Mobile pages use full-page capture except the command dialog. Desktop code/recovery workflows exercise the interactive controls; a scrollable workspace is not a full document screenshot. The empty live overview uses an empty-response API harness. All other captures use the labeled sample; the sample receipt has an unresolved operation and no reported duration or worker restoration.

The screenshot journeys assert no main/document horizontal overflow, visible drawer links meeting the mobile target threshold, and no page exceptions. Wide operational tables and code intentionally have their own horizontal scrolling. Chromium was used; other browser engines, breakpoints outside the two captured sizes, screen readers and full WCAG 2.2 AA conformance were not verified. The two screenshot journeys initially exceeded the default timeout; the mobile journey was also trying to toggle navigation behind the modal. The screenshot tests isolate that modal and use a dedicated capture budget.

## Remaining scope

- Production authorization, campaign execution or scheduling, agent/worker recovery, delivery and GitHub/SonarQube integration were not verified. No provider configuration controls are exposed without a backend contract.
- The timeline supports persisted marker lanes, order, interruption gaps, range, zoom, brush, filters, pause/follow and inspection. It does not imply operation durations or intervals not recorded by the API. Large-history frame timings and long-session memory were not benchmarked.
- Incident workflow boards, saved views, issue lifecycle mutations, multi-field backend incident facets and a third replay comparison lane are not implemented. The recording API currently supplies original and optional candidate only. The diff uses bounded plaintext artifacts and line-level treatment, not a language parser or changed-file navigator.
- Favorites, inbox/profile, full keyboard row navigation and exhaustive coverage of every possible state/action are not implemented. Recorded provider statuses are read-only; email/social are manual exports and chat previews.

Final automated results: typecheck and lint exited 0, Vitest reported 10 passed in 2 files, Playwright reported 7 passed, and Vite built in 3.00s. The main Vite entry grew from 135.08 kB gzip at baseline to 142.78 kB gzip; no runtime performance improvement is claimed.

## v5 refinement

Reviewed the complete desktop and mobile light/dark contact sheets for the 92 captures in `~/screenshots/afterlife/v5/`. The dark mobile sample overview is 1,250 px tall, down from 3,093 px in v4. The desktop overview shows the run summary, execution timeline and attention list within the 900 px viewport. The incident detail uses a single issue heading, a properties panel and recorded campaign activity. Since the contract does not associate each event with an incident, the activity list says so and links to retained events without claiming a causal match.

Chromium checks covered drawer tap targets, non-wrapping chips without clipped text, no page-level horizontal overflow, incident row keyboard navigation, and jumping from a changed-file button to the recorded diff header. Explicit mode badges and exported source markers remain unchanged. Wide tables and diff panes can still scroll locally. Final checks: typecheck and lint exited 0; 10 Vitest tests and 8 Playwright tests passed; Vite built in 3.00s.
