# Checkout experiment engine

Phase 02 evaluates the registered `@afterlife/fixture-checkout` application only. It is not a
generic fault injector. The fixture is local-only, uses synthetic customers and inventory, stores
application and payment-ledger state in separate SQLite databases, and does not contact payment
providers or other external targets.

## Plan and execute

```bash
npm run dev -- plan checkout --variant reference --seed 42 --json
npm run dev -- experiment checkout --variant reference --seed 42 --json --output ./evidence/reference/campaign.json
npm run dev -- matrix <run-id> --json --output ./evidence/reference/matrix.json
npm run dev -- failures <run-id> --json --output ./evidence/reference/failures.json
npm run dev -- replay <experiment-id>
npm run dev -- replay <experiment-id> --execute
npm run dev -- evidence <experiment-id> --output ./evidence
```

Campaign, matrix, and failure commands accept `--output <file>` for an atomic, mode-restricted
JSON/text export; `experiment checkout --json` includes the persisted campaign report.

The default plan includes completion, cancellation, rejection, and independent-customer same-SKU
controls; an interruption at every reachable declared commit boundary; one sequential duplicate;
and one synchronized concurrent double-submit. The independent-customer control and duplicate
case both use the pinned two-request boundary schedule. Only those registered classes are
executable. Plans pin the contract version, fixture revision,
variant, retry policy, scenario, scheduling variant, concurrency, and seed. Their case and plan
digests are validated before execution; attempt IDs are newly allocated for each repetition.

The plan's budgets bound unique cases, repetitions, concurrency, each experiment, the whole run,
and retained artifacts. Resume preserves the persisted campaign deadline; interrupted attempts
consume the same bounded repetition allowance as completed attempts. The default scheduling variant
is deterministic. The concurrent case uses
a fixture-owned boundary handshake rather than a timing delay: both requests pause after observing
the initial payment state, then resume in a fixed request order. Optional ATLAS priorities and CHAOS
selections can reorder registered cases but cannot remove mandatory entries or create actions.
Execution is always performed by the deterministic runner through the owned fixture-process
protocol; agent-produced shell commands are never run.

## Process and evidence lifecycle

The supervisor starts only the registered fixture executable with argument arrays and
`shell: false`. It verifies the fixture's experiment, attempt, process, and owner-token handshake at
each typed boundary. An observed boundary is persisted before the supervisor explicitly continues
or terminates the fixture. Controlled interruption uses SIGKILL only on that owned fixture
process, then restarts it with the same attempt state and performs the declared recovery request.
Worker-process recovery is separate: the worker is killed and restarted, owned fixture processes
are reconciled, unfinished attempts are marked interrupted, and only safe unfinished work resumes.

Attempts persist initial, boundary, interruption, restart, retry, and settled snapshots, ordered
operation events, invariant evaluations, and an evidence bundle. Artifact reads verify stored
content digests. Failure groups include stable semantic fingerprints, attempts, first and last
observations, reproduction rate and classification, evidence quality, pinned reproduction
configuration, and source revision. Infrastructure failures remain distinct from application
invariant failures.

The `reference` and `seeded_teaching` variants are measured against the same registered contract.
The latter is explicitly an educational seeded behavior, not a defect independently discovered
in a real application. Campaign totals and coverage are measurements; they are not implied by the
plan.
