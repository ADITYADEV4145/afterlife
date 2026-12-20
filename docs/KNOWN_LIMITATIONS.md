# Known limitations

- The dashboard uses current checkout/run evidence; the parallel supervisor and campaign API are not prerequisites and were not reimplemented.
- Active execution time, complete interruption totals, campaign spend and end-to-end verification duration are not measured by this projection. Coverage gaps stay visible rather than becoming zero.
- A candidate ready for review is not necessarily independently verified, merged or deployed. The report cannot certify success without mandatory evidence.
- Dashboard Dispatch settings are local drafts; delivery scheduling, recipient enrollment, callback reconciliation, tracked delivery and revocable shared links are not exposed. Keep PRIVATE exports within their authorized audience.
- Provider adapters preserve uncertainty after a network failure. Acceptance never implies receipt. The system cannot automatically reconcile providers that do not offer confirmation.
- Browser native notifications and cloud voice are not enabled; Apple Messages sharing is manual. No live model, Tirion, sponsor-quality, or external messaging run was made for this change.
