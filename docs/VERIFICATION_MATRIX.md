# Launch verification matrix

| Check                                                           | Base `4985598`                                    | Scope on launch branch                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`                                             | Passed                                            | Repository and both frontend workspaces                                                                |
| `npm run lint`                                                  | Passed                                            | Repository                                                                                             |
| `npm run format:check`                                          | Passed                                            | Repository                                                                                             |
| `npm test`                                                      | 148 passed, 26 files                              | Base tests plus replay and public-share projection                                                     |
| `npm run build`                                                 | Passed; existing dashboard bundle warnings        | API, dashboard and public site                                                                         |
| Desktop/mobile browser smoke                                    | Not run at baseline                               | Replay actions and evidence, dashboard sample preview and approval-gated PNG                           |
| Campaign capture                                                | Not applicable to baseline checks                 | Two short local fixture runs, one with the checked-in patch applied; see [provenance](DEMO_RUNBOOK.md) |
| Integration, worker-recovery and long-running acceptance suites | Historical results in [acceptance](acceptance.md) | Not repeated for launch                                                                                |
| Live models, Tirion, quality gate and notification delivery     | No launch verification                            | Not run; no external sends or new credentials                                                          |

The local capture restarted a synthetic **application** process. It is not the separate Omega
worker pull-the-plug demonstration and does not satisfy the six-hour event rule.
