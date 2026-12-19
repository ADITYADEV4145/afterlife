# Sponsor Integrations (Phase 01)

This document describes the Phase 01 sponsor integrations and their limits.

## Tirion Read-Only Inspection

- **Maximum Model Requests**: `4`
- **Denied Operations**: `write_file`, `edit_file`, `shell`
- **Use**: Live workflows inspect only the local `README.md`. Sanitized invocation metadata is persisted; the prompt itself is not. Candidate repairs are a separate bounded live-only operation.
- **Repair safety**: Candidate repair requires `AFTERLIFE_ALLOW_TIRION_REPAIR=true` and should only be used with a disposable workspace. It is disabled by default.

## Sonar Status Vocabulary

Sonar status checks use the following vocabulary:

- `pending`
- `passed`
- `failed`
- `unavailable`
- `stale`
- `unknown`

## Vortex Detection

Vortex readiness is queried independently from the SonarQube quality gate. The adapter reports `ready`, `not_configured`, `unavailable`, or `unknown`; readiness is not evidence of application behavior.

## Default AFTERLIFE Model

- **Default Model**: `google/gemini-3.5-flash-lite`

Set `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY`, and `SONAR_TOKEN` in the process environment for SonarQube checks. The repository never stores credential values. A missing token is reported as unavailable.
