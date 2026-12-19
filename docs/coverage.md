# Experiment coverage

`afterlife matrix <run-id>` prints a readable coverage summary; add `--json` for the validated
machine-readable matrix. The matrix reports declared, reachable, attempted, observed, and
unreachable boundaries separately. A planned interruption case counts as attempted when an attempt
starts; a boundary counts as observed only after the fixture reports it and the supervisor validates
ownership.

The matrix includes:

- unique planned, completed, passed, violated, inconclusive, unreachable, and unattempted cases
- attempts and repetitions, with invariant outcomes counted across persisted attempts
- infrastructure failures and confirmed invariant-violating cases
- planned and attempted interruption cases, successful and unsuccessful recovery, worker-interrupted
  attempts, and recovery violations

Formulas are included in the serialized matrix. Boundary coverage is
`unique observed declared reachable boundaries / declared reachable boundaries`. Experiment
completion is `completed unique cases / planned unique cases`. Invariant counts include each
persisted attempt, including repetitions. Empty denominators are handled explicitly by the
implementation.

This matrix describes the registered experiment set and the boundaries it observed. It does not
claim full application path, input, or scheduling coverage.
