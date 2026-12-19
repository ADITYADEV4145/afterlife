# Tirion task 15: versioned domain contracts

Implement only the `@afterlife/domain` workspace source and focused domain unit tests. Read the existing package manifest and TypeScript configuration first. Use the installed Zod 3 API and strict TypeScript; do not add dependencies or modify other packages, root configuration, documentation, or tests outside the domain contract/helper scope.

## Contracts

Export runtime Zod schemas and inferred TypeScript types for:

`Project`, `Run`, `WorkflowCheckpoint`, `AgentIdentity`, `AgentInvocation`, `AgentHandoff`, `ExperimentPlan`, `Experiment`, `ExperimentAttempt`, `Observation`, `Invariant`, `InvariantEvaluation`, `Failure`, `RepairCandidate`, `QualityAnalysis`, `VerificationResult`, `Artifact`, `ExternalOperation`, `RunEvent`, and `MorningReport`.

Every persisted record must have a stable identifier and `schemaVersion: 1`. Add applicable project/run/correlation/parent-operation IDs, UTC timestamps, monotonically ordered sequence numbers, source revision, configuration hash, attempt number, execution mode, agent identity, evidence references, status, and structured failure details. Use strict object schemas, Zod discriminated unions for outcomes, and explicit status enums; do not reduce multi-state outcomes to `success` booleans.

Run states are `created`, `queued`, `running`, `recovering`, `blocked`, `completed`, `failed`, and `cancelled`. External operation states are `planned`, `started`, `completed`, `failed`, `interrupted`, `unknown`, `reconciled`, and `skipped_with_reason`. Verification states are `passed`, `failed`, `inconclusive`, and `unavailable`. Execution modes are exactly `live`, `fixture_test`, and `recorded_replay`; never coerce one mode into another.

Implement tested transition functions that reject invalid state changes. Include all relevant discriminated outcome and record-specific schemas without introducing dependencies on storage, integrations, agents, or applications.

## Shared deterministic/process helpers

- Export `compareCodeUnits(a: string, b: string): number` with exact semantics `a < b ? -1 : a > b ? 1 : 0`. Do not use locale-aware comparison.
- Export `trustedChildPath(extraBinaries?: readonly string[]): string`. Return `dirname(process.execPath)`, then directories of supplied absolute binary paths, then exactly `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`. Never read or append `process.env.PATH`. Reject or ignore non-absolute binary paths, and deduplicate while preserving deterministic order.

## Tests

Add focused tests for every state transition family, invalid transitions, schema acceptance/rejection and strict unknown-key rejection, all three execution modes, comparator ordering/equality, and trusted PATH composition (including proof that inherited PATH is excluded). Keep tests deterministic and credential-free.

Keep exports reachable from `src/index.ts`. Do not commit. Do not run verification commands; the maintainer will run one consolidated pass after the related storage work is complete. Reread the files you changed before finishing.
