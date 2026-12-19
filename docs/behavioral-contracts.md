# Behavioral contracts

The versioned `afterlife.checkout.behavior` contract is defined and validated in
`packages/experiments/src/contract.ts`. Version `1.0.0` describes the local synthetic checkout
fixture and its terminal outcomes: `completed`, `rejected`, `cancelled`, `compensated`, and
`incomplete`.

Operations specify preconditions, observation points, and allowed terminal outcomes. The contract
defines a maximum recovery duration, retry behavior scoped to the logical intent, required evidence,
and human-readable recovery and outcome explanations. The strict fixture manifest registers the
`reference` and `seeded_teaching` variants, the separate `app.sqlite` and `ledger.sqlite` files,
local SQLite payment simulation, and `networkAccess: false`.

The nine declared, reachable process boundaries are:

1. before and after payment commit
2. before and after order persistence
3. before and after inventory commit
4. before and after confirmation enqueue
5. before the final response

The deterministic evaluator implements seven invariant families:

| ID  | Invariant                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------- |
| I1  | At most one successful payment per logical intent; rejected or cancelled work has no payment            |
| I2  | Order cardinality matches the terminal outcome                                                          |
| I3  | Payments and orders agree on intent, customer, and integer minor-unit amount, or payment is compensated |
| I4  | Initial inventory plus restocks equals available, committed, and discarded inventory                    |
| I5  | Confirmations are unique and correspond to committed orders                                             |
| I6  | Repeated responses for one intent remain stable                                                         |
| I7  | Independent customer intents remain isolated while buying the same SKU                                  |

Evaluations are pure functions of validated snapshots and contract inputs. They persist the
invariant ID, contract version, experiment and attempt IDs, expected and observed values, explicit
outcome, explanation, and evidence references. An in-progress recovery remains inconclusive until
the contract's recovery deadline has elapsed; it is not reported as a confirmed violation early.

`reference` is the correct implementation. `seeded_teaching` contains explicitly labeled
educational behavior used to demonstrate measured invariant violations. Neither variant calls a
real payment service or external application.
