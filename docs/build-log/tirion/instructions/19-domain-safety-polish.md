# Tirion task 19: final domain safety polish

Correct only `packages/domain/src/index.ts` and `packages/domain/src/index.test.ts`. Do not edit other files or run tests, typecheck, lint, format, builds, or Git commands.

Fix these concrete findings from the latest review:

- `trustedChildPath` still conditionally omits `dirname(process.execPath)`. Initialize its path with that directory directly, then add unique directories from absolute configured binaries and the fixed system directories. Preserve first-seen order and never inspect inherited `PATH`. Assert exact order in the test.
- `ExternalOperation` currently accepts a blank `skipReason` on a non-skipped status. Any defined `skipReason` must be rejected unless status is `skipped_with_reason`; that status requires a trimmed non-empty reason. Add both regression cases.
- `AgentHandoff.contextPayload` is an unrestricted record that could persist prompts or private reasoning. Replace it with a validated SHA-256 `contextDigest`, safe logical `contextReferences`, and optional `parentInvocationId`; keep a bounded short handoff reason. Update tests.
- Bound `AgentInvocation` failure `errorCode`, `message`, and timeout `reason` lengths (use `errorCode <= 80`, message/reason <= 300). Keep structured outcomes and matching top-level status.
- Replace `Artifact.logicalReference` with a validated opaque reference such as `artifact:<safe-id>` that cannot contain a path separator, and reject path-like references in tests.
- Keep run-only fields out of Project, keep all schemas strict/versioned, and avoid persisting raw prompts, raw responses, or arbitrary filesystem paths.

Reread both changed files before finishing. Keep the edits focused.
