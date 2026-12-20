# Observatory verification matrix

| Surface                     | Evidence and check                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Persisted workspace         | `npm run test:browser:real -w @afterlife/web` with fixture campaign and repair evidence.                        |
| SAMPLE workspace and tools  | `npm run test:browser -w @afterlife/web` tests theme contrast, navigation, sample evidence, replay and filters. |
| Core contracts and recovery | `npm test`, `npm run test -w @afterlife/web`, `npm run test:integration`, `npm run test:recovery`.              |
| Code and supply chain       | `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm audit`.                      |
| Not covered                 | Live sponsor requests, sustained large-event performance, real Observatory-only endpoint interoperability.      |
