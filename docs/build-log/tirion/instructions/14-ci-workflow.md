# Tirion task 14: CI workflow

Create exactly `.github/workflows/ci.yml` for the Phase 01 repository.

- Run on pushes and pull requests targeting `main`.
- Set read-only `contents: read` permissions.
- Use `actions/checkout@v4` and `actions/setup-node@v4`, Node 24, and npm caching.
- Install with `npm ci --ignore-scripts`.
- Run `npm run verify`.
- Do not use `npx`, add a Sonar/scanner step, add secrets, weaken quality gates, or claim CI has passed.

Do not edit any other file, install dependencies, run checks, or commit. Write the workflow and reread it.
