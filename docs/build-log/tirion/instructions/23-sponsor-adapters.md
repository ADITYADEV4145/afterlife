# Tirion task 23: implement Tirion, SonarQube, and Vortex adapters

Implement the sponsor adapters in `packages/integrations/src/index.ts` and focused tests in `packages/integrations/src/index.test.ts`. Add `resolveExecutable(configuredName, sourcePath?)` to `packages/domain/src/index.ts` and focused tests to `packages/domain/src/index.test.ts`, because all child-process adapters must resolve bare binary names once at startup. Do not edit any other files or run tests/typecheck/lint/format/build/Git commands.

Requirements:

## Shared executable resolution

- Absolute binary paths are normalized and checked as executable files. Bare names are resolved exactly once by searching the provided PATH string (defaulting to the current PATH only during startup), preserving directory order; do not consult PATH again for child execution.
- Reject relative paths containing separators. Use `accessSync(X_OK)` and `statSync().isFile()` (and appropriate Windows handling if practical); return an absolute path or throw a useful error.
- Children use only `trustedChildPath([resolvedAbsoluteBinary])`, never inherited PATH.

## Tirion

- Export typed adapter options/results, `TirionAdapter`, `classifyTirionExit`, `doctorReportsMissingProvider`, and `buildSanitizedTirionEnv`.
- Require the chosen workspace to resolve inside one of the approved roots using real paths, preventing symlink escape.
- Spawn Tirion with an argument array and explicit `shell: false`; use an absolute executable, safe cwd, sanitized minimal env, and trusted PATH. Do not pass `GOOGLE_API_KEY` or any other API/token/password environment value to Tirion; Tirion uses its credential store. Do not persist/log prompts or raw model output.
- Enforce timeout, AbortSignal cancellation, output byte caps, and process cleanup (terminate the process group on POSIX where available). Return typed failure outcomes for timeout, abort, spawn error, and output limit.
- Read-only inspection arguments must include `--max-model-requests 4` and deny exactly `write_file`, `edit_file`, and `shell`; do not deny `terminal` or `run_command`. Pass tool restrictions as separate argv entries, never a shell string. Use `--prompt-permission-mode fail-on-ask` and the real CLI flags `--format result-json`, `--max-model-requests`, and repeated `--deny-tool`.
- Classification contract: parse stdout only when it is a JSON object. JSON `permissions.denied > 0` or `tools.denials > 0` => `permission_denied`; nonzero exit plus `outcome.status === "incomplete"` => code `incomplete`, message `Tirion stopped before finishing (<reason-or-unknown>)`; JSON missing-provider error text (`no provider route can currently send|provider is not configured|sign in to a provider`) => blocked; any other non-empty JSON error => `non_zero_exit` with the error truncated to 300 chars; exit zero => completed with the parsed object. For unstructured output, `doctorReportsMissingProvider(stderr)` => blocked; `/fail-on-ask|permission request (was )?(denied|refused)/i` in stderr => `permission_denied`; otherwise nonzero exit => `non_zero_exit`. A healthy `+ ok ... authentication ...` doctor line is not a missing-provider result; any line containing `no provider route can currently send` is.
- Add tests for the exact step-limit/result-JSON misclassification regression, permission denials, missing provider JSON, ordinary server error, success, unstructured permission denial, healthy doctor authentication output, doctor no-provider output, PATH resolution, workspace escape, timeout/abort/output cap, and argv/env safety. Use injected spawn/run dependencies; never call real Tirion in tests.

## SonarQube and Vortex

- Implement a typed read-only SonarQube client using injectable `fetch`, bearer/basic auth in memory only, and a 15-second timeout. Missing credentials => `unavailable`; malformed/unrecognized responses => `unknown`; quality gate `OK` => `passed`; `ERROR` => `failed`; in-progress => `pending`; if latest analysis revision differs from requested source revision => `stale`. Never treat a historical passing analysis without a matching revision as a pass. Sanitize errors so tokens are never exposed.
- Keep Vortex detection separate from quality-gate status. Export a Vortex availability result with its own `available | unavailable | unknown` status; optionally call the configured Sonar CLI's documented `sonar system status --format json` using an injectable runner. Parse status conservatively. Do not report Vortex availability as a Sonar quality-gate pass/fail and do not run analysis.
- Add deterministic mocked-fetch/runner tests for quality statuses including stale historical results, missing credentials, malformed responses, token sanitization, and Vortex parsing.

Read the installed domain/package declarations and existing source before implementing. Keep changes small and do not add dependencies.
