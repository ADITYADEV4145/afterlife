# Known limitations

- The dashboard uses current checkout/run evidence; the parallel supervisor and campaign API are not prerequisites and were not reimplemented.
- Active execution time, complete interruption totals, campaign spend and end-to-end verification duration are not measured by this projection. Coverage gaps stay visible rather than becoming zero.
- A candidate ready for review is not necessarily independently verified, merged or deployed. The report cannot certify success without mandatory evidence.
- Dashboard delivery preferences are local drafts; the scheduler is configured separately on the host. Share URLs resolve only through the loopback API. TEAM and PUBLIC links are bearer links, and revocation cannot retract a downloaded copy.
- Provider adapters preserve uncertainty after a network failure. Acceptance never implies receipt. The system cannot automatically reconcile providers that do not offer confirmation.
- Browser notifications require opt-in and are on-page only. Apple Messages sharing is manual. ElevenLabs is unverified and not called unless a configured operator explicitly requests cloud audio. No live model, Tirion, sponsor-quality or external messaging run was made for this change.
