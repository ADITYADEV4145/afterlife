# Experiment replay

Recorded replay and experimental replay are separate operations:

```bash
npm run dev -- replay <experiment-id>
npm run dev -- evidence <experiment-id> --output ./evidence
npm run dev -- replay <experiment-id> --execute
```

The default `replay` command is `recorded_replay`: it reads persisted attempts, ordered events, and
snapshot/evidence artifacts, verifies their content digests through the artifact store, and
reconstructs the recorded result without starting the fixture.

`replay --execute` creates a new fixture attempt for the same experiment ID. It uses the original
campaign's validated plan, variant, fixture and contract revisions, seed, retry policy, source
revision, and configuration hash. The current registered fixture revision and persisted campaign
plan must still match. The new attempt receives a different attempt ID, is separately persisted,
and is subject to the original retained-artifact budget. Agent preferences cannot change its
configuration.

CLI run configuration hashes include the selected project and model together with the Git diff
from `HEAD` and non-ignored untracked workspace file contents at run creation, so local uncommitted
source is represented alongside the Git source revision.

`evidence` exports the integrity-checked recorded replay bundle as JSON. It does not execute a
fixture or change the campaign.
