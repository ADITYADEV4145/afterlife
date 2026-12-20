<div align="center">

<img src="docs/assets/banner.svg" alt="AFTERLIFE — Autonomous Software Resilience Engineering" width="100%" />

<br />

**Crash-test critical workflows, capture durable evidence, draft isolated patches, and verify recovery independently.**

<p>
  <a href="https://github.com/ADITYADEV4145/afterlife/actions/workflows/ci.yml"><img src="https://github.com/ADITYADEV4145/afterlife/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://sonarcloud.io/project/overview?id=ADITYADEV4145_afterlife"><img src="https://sonarcloud.io/api/project_badges/measure?project=ADITYADEV4145_afterlife&metric=alert_status" alt="Quality Gate Status" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.18.0-3c873a?style=flat&logo=node.js&logoColor=white" alt="Node.js >=22.18.0" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat&logo=typescript&logoColor=white" alt="TypeScript Strict" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-e2683f?style=flat" alt="MIT License" /></a>
</p>

<p>
  <a href="#dashboard">Dashboard</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#cli-reference">CLI</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#documentation">Docs</a>
</p>

</div>

---

AFTERLIFE is an autonomous software resilience engineering platform built in strict TypeScript. It interrupts controlled applications at real state boundaries (payment, order, inventory, confirmation), checks whether business invariants still hold, delegates candidate repairs to Tirion inside isolated Git worktrees, replays the full failure matrix independently, and hands engineers a reviewable report.

## Dashboard

The local Glass Dashboard reads persisted SQLite evidence directly from the loopback API and adapts to light and dark system appearances.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboard-overview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/dashboard-overview-light.png" />
    <img src="docs/assets/dashboard-overview-dark.png" alt="AFTERLIFE Mission Control dashboard showing campaign telemetry, execution timeline, and invariant violations" width="100%" />
  </picture>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dashboard-experiments-dark.png" alt="Experiments Matrix across checkout boundaries and invariants I1 through I7" width="100%" />
      <br />
      <sub><strong>Experiments Matrix</strong> — 15 checkout scenarios mapped across boundaries and invariants <code>I1–I7</code></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dashboard-repairs-dark.png" alt="Repairs and Candidates view with ARGUS verification gate and recorded source diff" width="100%" />
      <br />
      <sub><strong>Repairs &amp; Verification Gate</strong> — isolated candidates, ARGUS checks, and reviewable source diffs</sub>
    </td>
  </tr>
</table>

## How It Works

<p align="center">
  <img src="docs/assets/workflow.svg" alt="Four-stage autonomous loop: ATLAS maps boundaries, CHAOS interrupts and records evidence, PHOENIX investigates and drafts isolated patches, ARGUS verifies and hands over for human review" width="100%" />
</p>

| Capability               | What it guarantees                                                                                                                               |
| :----------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Controlled Crashes**   | Interrupts only the registered local fixture (`fixtures/checkout/`) at declared boundaries using owned child processes.                          |
| **Durable Storage**      | SQLite WAL with `synchronous=FULL`, foreign keys, versioned migrations, fencing-token leases, artifact digests, and JSONL event export.          |
| **Safe Recovery**        | Interrupted external operations remain ambiguous until reconciled rather than being blindly retried; SIGKILL tests verify checkpoint resume.     |
| **Isolated Repairs**     | Every candidate runs in a dedicated Git worktree with file-scope auditing. Deterministic policy gates verdicts; candidates never auto-merge.     |
| **Strict Mode Labeling** | `fixture_test`, `recorded_replay`, and `live` stay separated end-to-end so fixture runs are never presented as live model or production results. |

## Quick Start

### Prerequisites

- **Node.js** `>=22.18.0`

### 1. Run a local fixture workflow (no API key required)

```bash
git clone https://github.com/ADITYADEV4145/afterlife.git
cd afterlife
npm ci --ignore-scripts
npm run build
npm run dev -- doctor --json
npm run dev -- init --workspace .
npm run dev -- run --workspace . --mode fixture_test --json
```

Fixture runs use deterministic local adapters and do not call external providers. For `live` agent runs, set `GOOGLE_API_KEY`. Live candidate generation via Tirion is opt-in (`AFTERLIFE_ALLOW_TIRION_REPAIR=true`) and restricted to disposable workspaces. SonarQube and Vortex are optional integrations reported as unavailable when unconfigured.

### 2. Launch the local dashboard

Seed a fixture checkout campaign and repair review, then start the loopback API (`:8787`) and web UI (`:3000`):

```bash
export AFTERLIFE_DB_PATH="$PWD/.afterlife/afterlife.sqlite"
npm run dev -- experiment checkout --variant seeded_teaching --json
npm run dev -- repair start <campaign-run-id> --mode fixture_test --json
npm run build
node apps/api/dist/main.js
```

In a second terminal:

```bash
npm run dev -w @afterlife/web
```

Open `http://127.0.0.1:3000`. Vite proxies `/api` requests to the loopback API on port `8787`.

> **Capturing screenshots:** Run `npm run test:browser:real -w @afterlife/web` with the same absolute `AFTERLIFE_DB_PATH` and set `AFTERLIFE_SCREENSHOT_DIR` to capture desktop and mobile views in both light and dark themes.

## Measured Fixture Results

Campaigns run 15 deterministic checkout experiments (30 attempts) against separate application and payment-ledger SQLite databases (`fixtures/checkout/`):

| Run / Variant                     | Experiments | Violated | Invariant Violations | App Failure Groups | Outcome                                                       |
| :-------------------------------- | ----------: | -------: | -------------------: | -----------------: | :------------------------------------------------------------ |
| `reference`                       |          15 |        0 |                    0 |                  0 | Clean baseline (0 infrastructure failures)                    |
| `seeded_teaching`                 |          15 |       10 |                   56 |                 28 | Reproducible double-charge & consistency violations           |
| `good` candidate (`fixture_test`) |          15 |        0 |                    0 |                  0 | `ready_for_review` (10/10 failures, 4/4 controls, 9/9 bounds) |
| `bad` candidate (`fixture_test`)  |           — |        — |                    — |                  — | `rejected` (forbidden file-scope change)                      |

The good fixture candidate is marked `review_required` (`fullyVerified: false`) because its expected test behavior change and unavailable SonarQube/Vortex evidence require human review. See [`STATUS.md`](STATUS.md) and [`docs/acceptance.md`](docs/acceptance.md) for full records, including the single live run attempt that stopped at CHAOS on Gemini `RESOURCE_EXHAUSTED`.

## Architecture

```mermaid
flowchart LR
  CLI[CLI / Worker] --> O[Omega Workflow]
  O --> A[ATLAS · Map]
  A --> C[CHAOS · Interrupt]
  C --> F[Checkout Fixture]
  F --> S[(SQLite WAL + Artifacts)]
  S --> P[PHOENIX · Patch]
  P --> W[Isolated Git Worktree]
  W --> G[ARGUS · Verify]
  G --> S
  S --> API[Loopback API :8787]
  API --> UI[Glass Dashboard :3000]
  S --> N[Report Connectors]
```

<details>
<summary><strong>Workspace layout</strong> (click to expand)</summary>

<br />

| Path                          | Role                                                                          |
| :---------------------------- | :---------------------------------------------------------------------------- |
| `apps/cli`                    | Operator CLI (`doctor`, `init`, `run`, `experiment`, `repair`, `notify`, ...) |
| `apps/worker`                 | Lease-fenced worker process with checkpoint resume and graceful shutdown      |
| `apps/api`                    | Loopback read-only HTTP + SSE API serving persisted SQLite evidence           |
| `apps/web`                    | React 19 + Vite glass dashboard with timeline, matrix, replay, and reports    |
| `packages/domain`             | Versioned Zod contracts, execution modes, transition rules, process helpers   |
| `packages/storage`            | SQLite WAL store, migrations, leases, checkpoints, operation journal          |
| `packages/agents`             | ATLAS, CHAOS, PHOENIX, and ARGUS definitions on `@future-agi/omega-sdk`       |
| `packages/orchestration`      | Synchronous checkpointing and durable execution on Omega 1.3.0                |
| `packages/experiments`        | Deterministic checkout plan, boundary runner, invariant evaluator, replay     |
| `packages/repair`             | Evidence packaging, isolated worktrees, scope audit, verification policy      |
| `packages/integrations`       | Tirion subprocess adapter, SonarQube freshness checks, Vortex detection       |
| `packages/notify`             | Idempotent report rendering and delivery connectors (Slack, Discord, SMTP...) |
| `packages/dashboard-contract` | Shared Zod API schemas between `apps/api` and `apps/web`                      |
| `fixtures/checkout`           | Local-only synthetic checkout app with separate app and payment-ledger DBs    |

</details>

## CLI Reference

All commands accept `--json` for machine-readable output. Pass `--replay-file <path>` with `recorded_replay` to supply recorded response strings.

<details open>
<summary><strong>Workflow &amp; Operations</strong></summary>

<br />

| Command                                                                              | Purpose                                                                          |
| :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| `npm run dev -- doctor --json`                                                       | Check runtime, Omega provider registration, Tirion, Vortex, SonarQube, & storage |
| `npm run dev -- init --workspace <path>`                                             | Initialize project metadata and durable SQLite storage                           |
| `npm run dev -- run --mode <live\|fixture_test\|recorded_replay> --workspace <path>` | Start a resilience workflow                                                      |
| `npm run dev -- status <run-id>`                                                     | Show run status, checkpoints, and external operations                            |
| `npm run dev -- resume <run-id>`                                                     | Resume from the latest durable workflow checkpoint                               |
| `npm run dev -- events <run-id>`                                                     | List sanitized run events                                                        |
| `npm run dev -- inspect <run-id>`                                                    | Inspect the result artifact, checkpoints, and evidence references                |
| `npm run dev -- export <run-id>`                                                     | Export run events as JSONL                                                       |
| `npm run dev -- cancel <run-id>`                                                     | Request cancellation of a running workflow                                       |

</details>

<details>
<summary><strong>Experiments, Replay &amp; Evidence</strong></summary>

<br />

| Command                                                                                       | Purpose                                                             |
| :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| `npm run dev -- plan checkout [--variant reference\|seeded_teaching]`                         | Print the deterministic checkout experiment plan                    |
| `npm run dev -- experiment checkout [--variant reference\|seeded_teaching] [--output <file>]` | Run and optionally export the bounded checkout campaign             |
| `npm run dev -- matrix <run-id> [--output <file>]`                                            | Show or export boundary, experiment, invariant, & recovery coverage |
| `npm run dev -- failures <run-id> [--output <file>]`                                          | Show or export grouped application and infrastructure failures      |
| `npm run dev -- replay <experiment-id>`                                                       | Reconstruct recorded evidence without executing the fixture         |
| `npm run dev -- replay <experiment-id> --execute`                                             | Create a new attempt using the original pinned configuration        |
| `npm run dev -- evidence <experiment-id> --output <directory>`                                | Export integrity-checked recorded evidence                          |

</details>

<details>
<summary><strong>Autonomous Repair &amp; Notifications</strong></summary>

<br />

| Command                                                                                    | Purpose                                                               |
| :----------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| `npm run dev -- repair start <source-run-id> --mode <live\|fixture_test\|recorded_replay>` | Start a bounded repair workflow from a completed campaign             |
| `npm run dev -- repair inspect <task-id\|run-id> [--json]`                                 | Inspect persisted repair steps, external ops, status, and artifacts   |
| `npm run dev -- repair export <task-id\|run-id> [--output <file>]`                         | Export JSON evidence, Markdown review, and a reviewable patch sidecar |
| `npm run dev -- notify <run-id> [--dry-run] [--json]`                                      | Render or deliver the persisted run report                            |
| `npm run dev -- notify channels [--json]`                                                  | Show channel readiness with recipients masked                         |
| `npm run dev -- run --notify`                                                              | Deliver reports after the run completes                               |

</details>

## Testing & Verification

```bash
npm run verify              # lint + prettier + typecheck + unit + integration + recovery + build
npm test                    # unit tests
npm run test:integration    # integration tests
npm run test:recovery       # process-level SIGKILL worker & experiment recovery tests
npm run test -w @afterlife/web
```

## Documentation

| Area             | Guides                                                                                                                                                          |
| :--------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Core & Ops**   | [Architecture](docs/architecture.md) · [Recovery](docs/recovery.md) · [Development](docs/development.md) · [Project Status](STATUS.md)                          |
| **Experiments**  | [Experiment Engine](docs/experiment-engine.md) · [Behavioral Contracts](docs/behavioral-contracts.md) · [Coverage](docs/coverage.md) · [Replay](docs/replay.md) |
| **Repair**       | [Repair Engine](docs/repair-engine.md) · [Verification Policy](docs/verification-policy.md) · [Candidate Isolation](docs/candidate-isolation.md)                |
| **Reporting**    | [Notifications](docs/notifications.md) · [Morning Report](docs/morning-report.md) · [Dashboard API Contract](docs/dashboard-api-contract.md)                    |
| **Integrations** | [Sponsor Integrations](docs/sponsor-integrations.md) · [Acceptance](docs/acceptance.md) · [Build Log](docs/BUILD_LOG.md)                                        |

## License

MIT — see [LICENSE](LICENSE).
