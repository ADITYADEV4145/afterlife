# ADR 0001: AFTERLIFE Phase 01 Architecture

## Status

Accepted and implemented for Phase 01; final verification remains pending.

## Context

AFTERLIFE needs to evaluate application resilience, preserve reproducible evidence, coordinate candidate repairs, and recover its own worker after interruption. The architecture must keep test fixtures separate from live provider calls and avoid claiming exactly-once side effects for arbitrary external systems.

## Decisions

1. Use npm workspaces, Node.js `>=22.18.0`, strict TypeScript, and ESM.
2. Define versioned, runtime-validated domain contracts and store durable evidence in SQLite with migrations, foreign keys, WAL, and `synchronous=FULL`.
3. Use Node's built-in `node:sqlite` to avoid a native npm binding and keep installation reproducible.
4. Use the published Omega 1.3.0 API for real workflow execution and checkpoints. Implement against installed declarations and documented APIs, not a custom loop presented as Omega.
5. Define ATLAS, CHAOS, PHOENIX, and ARGUS using the Omega SDK's `agent` and configure providers through its `ProviderRegistry`.
6. Keep `live`, `fixture_test`, and `recorded_replay` as distinct execution modes.
7. Journal external operations. Hold ambiguous Tirion side effects for review rather than retrying automatically; do not promise exactly-once behavior for arbitrary systems.
8. Use Omega's SQLite tool journal alongside AFTERLIFE's own operation journal, because they protect different recovery boundaries.

## Consequences

The design prioritizes durable, inspectable evidence and recovery over claiming that unacknowledged external effects can be safely repeated. Phase 01 deliberately uses a static local checkout artifact and does not execute arbitrary application code.
