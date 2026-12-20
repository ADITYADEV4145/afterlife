# Dashboard API Contract Specification

This document defines the REST API and Server-Sent Events (SSE) contract for the Dashboard backend. It is grounded in `apps/web/src/api/contract.ts` as the precise field authority.

## Base URL & Routing

- Base path: `/api/v1`
- Protocol: HTTP REST and Server-Sent Events (SSE) over local same-origin connections.

## Common Types & Pagination

- Paginated lists return:
  ```ts
  {
    items: T[],
    nextCursor: string | null
  }
  ```
- Lists accept an opaque `cursor` and return at most 250 items per page. The client rejects repeated cursors and stops after 20 pages.
- Event history and the initial stream accept `?after=<stable event ID>`. The SSE endpoint emits unnamed messages with `id: <event ID>` and `data: <RunEvent JSON>`, ordered by strictly increasing persisted `sequence` within the run. On reconnect, honor the browser's `Last-Event-ID` header before the query parameter, and replay missing events before sending newer ones. GET and stream setup must never start a run.
- Read modes: `live`, `fixture_test`, `recorded_replay`. POST accepts only the first two. SonarQube statuses are `pending`, `passed`, `failed`, `unavailable`, `stale`, and `unknown`.

---

## Endpoints

### 1. Health & System

- **`GET /api/v1/health`**
  - Returns `{ status, localDemoEnabled, runCreationEnabled? }`.

### 2. Projects & Runs

- **`GET /api/v1/projects`**
  - List projects (paginated).
- **`GET /api/v1/runs`**
  - List execution runs (paginated).
- **`POST /api/v1/runs`**
  - Create a new run.
  - Body: `{ projectId, mode, idempotencyKey }`. Return the created or already accepted Run. Enforce registered project approval; repeated identical keys do not start new runs.
- **`GET /api/v1/runs/:runId/summary`**
  - Retrieve summary metrics and state for a specific run.
  - `experimentsWithViolations` counts distinct experiment cases with at least one violated evaluation. The legacy `confirmedFailures` field counts application failure groups.
  - `invariantViolations` counts persisted violated evaluations, not distinct failure groups. `repairsReadyForReview` counts final ready-for-review candidate verdicts for the run or its linked same-mode repair runs. Missing evidence is reported as `null`.
- **`GET /api/v1/runs/:runId/events`**
  - Retrieve historical events for a run. The optional `after` query takes a persisted event ID from the selected run.
- **`GET /api/v1/runs/:runId/events/stream`**
  - Native SSE stream for live run events (`Last-Event-ID` supported).
- **`POST /api/v1/runs/:runId/blackout/interrupt`**
  - Interrupt a run / worker.
  - Body: `{ workerId: string, idempotencyKey: string }`
- **`POST /api/v1/runs/:runId/blackout/restore`**
  - Restore a run / worker after blackout.
  - Body: `{ workerId: string, idempotencyKey: string }`

### 3. Experiments & Candidates

- **`GET /api/v1/runs/:runId/experiments`**
  - List experiments for a run.
  - Evaluations include the checkout invariant's name and description when the definition is known.
- **`GET /api/v1/runs/:runId/experiments/:expId`**
  - Retrieve specific experiment details.
- **`GET /api/v1/runs/:runId/candidates`**
  - List experiment candidates, with an optional lifecycle state from `PROPOSED`, `GENERATING`, `ANALYZING`, `REPLAYING`, `REJECTED`, `VERIFIED`, `INCONCLUSIVE`, `BLOCKED`, or `NEEDS_HUMAN_REVIEW`.
- **`GET /api/v1/runs/:runId/repair-history`**
  - Return ordered repair candidates, timestamped lifecycle transitions, check outcomes, blocking reasons, PHOENIX citation review, Tirion operation status/classification/duration, and bounded prompt section names with SHA-256 digests. Raw prompts and provider responses are not returned.
- **`GET /api/v1/runs/:runId/candidates/:id`**
  - Retrieve candidate details.
- **`GET /api/v1/runs/:runId/candidates/:id/quality`**
  - Retrieve quality metrics for a candidate.

### 4. Incidents & Replays

- **`GET /api/v1/runs/:runId/incidents`**
  - List incidents associated with a run.
  - Known invariant definitions, first-observation experiment IDs and recorded violation counts are included when available.
- **`GET /api/v1/runs/:runId/incidents/:incidentId`**
  - Retrieve incident details.
- **`GET /api/v1/runs/:runId/incidents/:incidentId/replay`**
  - Access recorded replay data (read-only).
- **`GET /api/v1/runs/:runId/universes`**
  - Returns the latest persisted parallel-universe comparison linked to the selected source run (or the comparison run when addressed directly), plus its replay-bundle references.
  - The comparison identifies its source experiment run, source revision, seed, variant, and interruption boundary. Each row contains the universe, boundary, run status, expected reference outcome, observed measurements and request states, invariant outcomes, and business equivalence to `normal`.
  - Each bundle reference includes the universe, artifact ID, logical reference, artifact name, and SHA-256 digest. Bundles are fixture-only and contain the source run ID, workspace source revision, fixture revision, initial state, operation events, interruption schedule, explicit `expectedVariant: "reference"` outcome, selected observed variant outcome, verification decisions, and repair identity (or `null`).
  - Response:
    ```ts
    {
      comparison: {
        schemaVersion: 1, runId, sourceRunId, sourceRevision, generatedAt,
        seed, variant, boundaryId,
        rows: [{
          universe, boundaryId, status, reason,
          expected: UniverseObservation,
          observed: UniverseObservation,
          businessEquivalent
        }]
      },
      bundles: [{ universe, artifactId, logicalReference, digestSha256, name }]
    }
    ```

### 5. Supervision, Receipts & Reports

- **`GET /api/v1/runs/:runId/supervisor`**
  - Retrieve supervisor status and controls.
  - The latest recorded `worker.lease_acquired` event and matching receipt provide historical lease details, not supervisor availability or process liveness.
- **`GET /api/v1/runs/:runId/receipts`**
  - Retrieve persisted worker recovery receipts. Replacement fencing tokens, checkpoint, steps skipped or executed after resume, and outcome come from the receipt. Resume and completion events reference the receipt. Lease expiry does not by itself identify what stopped the old worker.
- **`GET /api/v1/runs/:runId/morning-report`**
  - Retrieve the morning report manifest. The optional `handover` object contains the v1 Dispatch schema: source mode, outcome and outcome references, nullable measurements with confidence and originating record IDs, timeline, evidence, and explicit limitations. Legacy fields remain available.
- **`GET /api/v1/runs/:runId/artifacts/:artifactId`**
  - Access scoped and integrity-checked build/run artifacts. A repair patch artifact returns its original envelope unless requested with `?format=diff`.

### 6. Local Demo Campaigns

Campaign routes are available only when `AFTERLIFE_LOCAL_DEMO=true` and the request uses a loopback Host.

- **`GET /api/v1/campaigns`** and **`GET /api/v1/campaigns/:campaignId`**
  - Return campaign records with workers, interruptions, recovery receipts, and the independent `verifyCampaign` result.
  - The verification result includes `ok`, blocking `findings`, and non-failing informational `notes`. A note may report that a restart time was inferred from the recovery receipt because the replacement launch was not registered.
- **`GET /api/v1/campaigns/:campaignId/kill-preview`**
  - Return active registered workers as `{ id, role, pid, runId, phase }`.
- **`POST /api/v1/campaigns/:campaignId/commands`**
  - Body: `{ command: "kill_all_agents", confirmCampaignId, expectedWorkerIds }`.
  - Returns `409` if the confirmation or order-insensitive active worker set is stale; otherwise returns `202` with the pending command. The API only enqueues it; the supervisor performs guarded termination and recovery.
  - All responses are validated against the dashboard contract schemas.

---

## Operational Constraints & Integration Notes

- **Identity & Workers:** Validated opaque identity without PIDs. Authoritative state before/actual exit/restore is tracked strictly through designated tracked workers.
- **Mutation restrictions:** Bind to loopback by default. Restrict blackout routes to explicitly enabled local demo mode, require a trusted same-origin Origin and JSON content type, and do not enable cross-origin mutation requests. Match the selected run and worker identity against supervisor state, reject stale or unknown IDs, and make commands idempotent. Interruption confirmation follows actual OS process exit. Restore starts a fresh worker and runs Omega reconciliation; it is not an optimistic UI state.
- **Testing & Fixtures:** Fixtures represent actual testing scenarios, whereas application sample snapshots are maintained separately, clearly labeled, and mutation-free.
- **Artifacts:** Verify the run owns the artifact and return it with a safe attachment disposition and nosniff; exclude binary and large content from events. Do not return executable model output as HTML.
- **Evidence:** Null metrics are not measured. In particular a duplicate effect count of zero requires a measured reconciliation. Report counters are distinct and derive from the versioned manifest, not generated prose.
- **Backend Status:** The local API reads the same SQLite database and artifacts as the CLI. Run creation and Blackout commands return `503` until an approved launch configuration and a worker supervisor are available, respectively. Recovery receipts are empty when no authoritative receipt is stored. Legacy `notify` routes are not mounted; Dispatch routes are documented in [dispatch.md](dispatch.md).

## Dispatch previews and exports

Dispatch uses the selected run’s persisted Morning Report. The API exposes voice preview, revocable share snapshots, and WhatsApp status callbacks; the one-shot scheduler is CLI-driven, and there is no direct send, publish, or provider-delivery endpoint. Engineering, chat, and HTML email previews are internal. Public summaries, social drafts, and story cards contain only allowlisted aggregate counts and fixed labels; they exclude report text, run IDs, timestamps, evidence, and artifact references. Unmeasured counts remain unavailable. Fixture and replay exports identify their source. Voice and WhatsApp are not configured.

Optional experiment fields are `agentRunId`, `reproductionFrequency: { reproduced, attempted }` (nonnegative counts, with reproduced no greater than attempted), and `snapshotDifferences` (recorded descriptions). If omitted, the dashboard does not infer them.

The execution trace recognizes `application_interrupted`, `application_recovered`, and `incident_resolved` in persisted sequence order. Resolution is shown only when its event cites evidence. Process recovery and incident resolution are separate observations.

Agent summaries may include an ISO 8601 `observedAt` timestamp. When omitted, the topology shows that observation time was not recorded; it does not substitute the run start or an unrelated event timestamp.

The dashboard also recognizes `LOKI` and `SUPERVISOR` in agent summaries and as the current agent. Summaries accept up to six agents. `heartbeatAt`, `checkpoint`, `failed`, and `recoveries` are optional agent observations; absent fields are not zero or healthy. The independent supervisor endpoint remains authoritative for worker controls.

Run events may include `agent`, `severity`, `traceId`, and `checkpoint`. The execution workspace positions observations by persisted sequence, not inferred wall-clock durations. Its downloadable event index is restricted to sequence, timestamp, and the validated agent identifier.

The campaign configuration screen submits the existing start-run request only. Schedules, budgets, workflow/invariant selection, provider configuration and delivery history are not part of that request and are not simulated in the UI.
