# Tirion task 13: development, sponsor, and acceptance docs

Create exactly three files: `docs/sponsor-integrations.md`, `docs/development.md`, and `docs/acceptance.md`. These describe Phase 01 requirements; do not imply the integrations, CLI workflows, tests, or recovery behavior exist yet.

- Sponsor integrations: planned Tirion read-only policy (`maxModelRequests: 4`, denied `write_file`, `edit_file`, `shell`); Sonar status vocabulary (`pending`, `passed`, `failed`, `unavailable`, `stale`, `unknown`); Vortex detection requirement and current environment state that Vortex is disabled, so no Vortex feedback is available; default AFTERLIFE model `google/gemini-3.5-flash-lite`. Never include credential values.
- Development: Node `>=22.18.0`, npm workspace workflow, intended `npm ci`, build, typecheck, lint, formatting and test scripts. Explain these commands are not yet verified and `npm ci` requires the lockfile to be generated.
- Acceptance: concise unchecked Phase 01 checklist for contracts/storage, genuine Omega workflow and checkpoint resume, distinct modes, sponsor integrations, CLI, fixture round trip, and worker SIGKILL recovery with non-repeated completed operations. Mark every implementation item pending/unverified.

Keep docs concise and factual, with no prior-prototype mention or AI/tool credits. Do not edit other files, source, CI, lockfiles, Tirion result/build-log files; do not install or run checks or commit. Write and reread only these three requested docs.
