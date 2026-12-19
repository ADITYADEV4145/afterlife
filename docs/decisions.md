# Phase 01 Decisions

- Use npm workspaces, strict TypeScript ESM, Node.js `>=22.18.0`, Zod, and Vitest.
- Use Node.js `node:sqlite` with WAL, `synchronous=FULL`, foreign keys, migrations, and transactional run updates.
- Use Omega 1.3.0 `AgentWorkflowRunner` and `SqliteOmegaDurableTaskJournalStore` for genuine workflow execution and tool-node recovery.
- Keep a separate AFTERLIFE operation journal for observable Tirion calls; do not repeat ambiguous external operations automatically.
- Require explicit `AFTERLIFE_ALLOW_TIRION_REPAIR=true` opt-in before candidate repair can modify a workspace.
- Keep `live`, `fixture_test`, and `recorded_replay` distinct. Fixture and replay modes never contact live sponsors or model providers.
- Use the versioned local checkout sample to exercise deterministic observation without claiming arbitrary application execution.
- Keep SonarQube quality status separate from Vortex readiness and behavioral verification.

The implementation is in place; verification results and any blockers are tracked in `STATUS.md` and `docs/acceptance.md`.
