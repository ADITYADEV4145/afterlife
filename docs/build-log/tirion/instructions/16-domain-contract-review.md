# Tirion task 16: correct domain contract review findings

Review and correct only `packages/domain/src/index.ts` and its focused unit tests. Preserve the existing public contract names where possible. Do not modify other packages, root configuration, or docs, and do not run tests, typecheck, lint, format, builds, or Git commands.

The previous implementation has several concrete defects to fix:

1. Remove every `any`/type escape. The external-operation state machine must use exactly `planned`, `started`, `completed`, `failed`, `interrupted`, `unknown`, `reconciled`, and `skipped_with_reason`; do not add `cancelled`.
2. `trustedChildPath` must use `dirname` and `isAbsolute` from `node:path`, include `dirname(process.execPath)`, include only directories of supplied absolute binary paths, append exactly `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`, preserve deterministic first-seen order with deduplication, and never read `process.env.PATH`. Avoid broad catch blocks and manual path parsing.
3. `AgentInvocation` must not persist raw `prompt` or raw `response` text. Store safe operation metadata such as model, execution mode, attempt, input/output SHA-256 digests, token usage, outcome, failure details, and evidence references instead.
4. `QualityAnalysis` must represent application status as exactly `pending`, `passed`, `failed`, `unavailable`, `stale`, or `unknown`; preserve any raw Sonar gate value in a separate optional field if needed.
5. Validate SHA-256 digests as exactly 64 hexadecimal characters. `configurationHash` fields should also use the same 64-hex digest contract.
6. Add applicable fields required by the Phase 01 domain spec that are currently missing: a run correlation ID; source revision/configuration hash/mode/attempt/correlation/evidence metadata on the appropriate persisted contracts; external operation logical key, parent linkage, attempt and execution mode; and an explicit reason when an operation is `skipped_with_reason`. Keep each contract strict and versioned.
7. Keep all 20 required record schemas and inferred types, explicit discriminated outcomes, and tested state transitions. Do not persist private reasoning, sensitive prompts, or credentials.

Add regression assertions for each correction, especially rejection of raw prompt/response fields and unknown keys, all allowed quality statuses, exact digest constraints, exact operation statuses, path helper behavior, and no inherited PATH. Keep tests deterministic and credential-free. Reread changed files before finishing.
