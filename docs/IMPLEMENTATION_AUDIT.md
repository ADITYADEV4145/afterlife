# Implementation audit

Audit base: `main` at `49855989`. This inventory records existing capabilities separately from the Dispatch changes; historical results belong to their original execution modes.

GitHub reports repository creation at `2026-12-19T14:22:08Z`; the oldest commit reachable from the audit base is dated `2026-12-19` (`914e5ff`). These dates do not establish eligibility for pre-existing work; preserve their history and defer any such determination to the organizers.

| Capability                                                                       | Status                                                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Durable Omega workflow, evidence store, recovery, synthetic checkout experiments | Implemented; see [existing acceptance evidence](acceptance.md). No live campaign was run for this change.                 |
| Repair review, independent verification and replay                               | Implemented for the registered fixture. The previously documented live sponsor result is not replaced by sample evidence. |
| Local dashboard, run-scoped API and v1 manifest                                  | Implemented. Dispatch extends the existing manifest without renaming its endpoint.                                        |
| Supervisor, lifecycle history, universe comparison, LOKI                         | Parallel branch; not implemented here.                                                                                    |
| Canonical Dispatch handover, report and artifact previews                        | Implemented against current persisted checkout evidence and separately labeled samples.                                   |
| Dispatch delivery and public sharing                                             | See the Dispatch section below.                                                                                           |

## Dispatch

The CLI can enqueue and drain due live-source reports using server-side destination settings. The outbox retains delivery identity, retries and WhatsApp status updates across restarts. The loopback API creates revocable, expiring snapshots with server-side visibility. Browser notifications are opt-in and on-page; voice can use device speech or the ElevenLabs adapter. Provider delivery and cloud synthesis are unverified against live services.

Baseline `typecheck`, `lint`, `format:check` and build passed. The workspace tests require built package exports; starting tests in a clean tree before typecheck produced package resolution errors. After typecheck/build the baseline passed (148 root unit tests and 13 dashboard workspace tests).
