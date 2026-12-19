# Tirion task 12: architecture and recovery documentation

Create exactly three files: `docs/architecture.md`, `docs/recovery.md`, and `docs/decisions/0001-phase-01-architecture.md`. These are design docs for the settled Phase 01 specification, not claims about completed implementation.

- Architecture: describe the domain, SQLite storage, integrations, four agent identities, genuine Omega workflow orchestration, worker, and CLI boundaries. Include `live`, `fixture_test`, and `recorded_replay` as distinct modes. State that the current repository is only a scaffold and these modules are pending.
- Recovery: describe intended durable checkpoints/resume, SQLite WAL/FULL durability, leases/fencing, event export reconciliation, external-operation ambiguity, and the SIGKILL recovery acceptance test. Mark the behavior and test as pending.
- ADR 0001: record the settled Phase 01 choices (npm workspaces/strict TypeScript ESM, `node:sqlite` where supported, published Omega 1.3.0 APIs, durable evidence, distinct execution modes, and no automatic retries for ambiguous Tirion effects). Clearly label implementation status as pending.

Keep docs concise, factual, and free of credentials, AI/tool credits, or claims of passing tests. Do not edit source, other docs, CI, build-log files, install dependencies, or commit. Write and reread only the three requested files.
