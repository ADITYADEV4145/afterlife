# Blackout Mode

Blackout interrupts only a worker started and tracked by an explicitly enabled local supervisor. It does not terminate the control plane. The dashboard sends an opaque run and worker identity, never a PID, and updates from supervisor observations. The backend must reject cross-origin mutations and stale worker identities.

Before interrupting, inspect the worker identity, operation, checkpoint, and completed work. Confirm **PULL THE PLUG** and check that the supervisor confirms actual process exit. **RESTORE WORKER** asks the supervisor to start a new worker and recover the original workflow. Compare the receipt against persisted checkpoints and CLI evidence: worker identities, work reused, retries, ambiguous work, duration, and duplicate completed effects. A missing duplicate count means not measured, not zero.

Core supervisor and CLI are not included in this branch. Run these instructions against the real control plane before presenting recovery as proven. In sample mode the controls are disabled and there are no fake receipts.
