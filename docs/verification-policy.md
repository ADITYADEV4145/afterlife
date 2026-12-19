# Repair Verification Policy

The repair workflow separates evidence collection from verdict selection. PHOENIX and ARGUS provide
bounded structured analysis, but neither can override deterministic records or acceptance criteria.

The evaluator requires a matching source revision, accepted file scope, an expected baseline
regression failure, a passing candidate regression, passing replay of the original failed cases,
passing control and boundary cases, intact evidence, and no unresolved ambiguous external
operation. Existing suites run in full. A suite failure normally rejects the candidate; the
recorded repair has one explicit expected behavior change because the seeded-teaching integration
assertion requires the intentional defect to remain present. That command is retained as failed,
never counted as passing, and can only make a candidate reviewable when every other suite and
independent behavior check passes.

| Outcome                         | Meaning                                                                                             |
| :------------------------------ | :-------------------------------------------------------------------------------------------------- |
| `verified_ready_for_review`     | All required behavior, quality, and independent checks passed.                                      |
| `review_required`               | The known seeded-fixture assertion still fails after the repair; human review is required.          |
| `rejected_behavior`             | Candidate regression, existing tests, original failures, controls, or boundaries failed.            |
| `rejected_quality`              | Applicable SonarQube gate failed.                                                                   |
| `rejected_scope`                | Candidate changed forbidden or unapproved files or exceeded its limits.                             |
| `inconclusive`                  | Required evidence is absent, malformed, or does not establish the expected baseline failure.        |
| `blocked_external_verification` | Behavior evidence is sufficient for review, but SonarQube or Vortex is unavailable or unconfigured. |
| `requires_human_decision`       | An external operation is ambiguous or independent review disagrees with measured evidence.          |

An unavailable, stale, unknown, or pending SonarQube status is never a quality pass. Such a
behaviorally passing candidate can be retained with status `ready_for_review`, while its outcome
remains `blocked_external_verification` and `fullyVerified` is false. Ambiguous operations are held
for human review. `review_required` also retains status `ready_for_review` but remains not fully
verified; the old assertion and unavailable quality evidence stay visible as blockers. No policy
outcome authorizes automatic merge.
