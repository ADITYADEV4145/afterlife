# Tirion task 24: define Omega agent identities and provider routing

Implement only `packages/agents/src/index.ts` and a focused `packages/agents/src/index.test.ts`. Use the installed `@future-agi/omega-sdk` and `@future-agi/omega-core` declarations; do not invent or shim SDK methods. Do not run tests/typecheck/lint/format/build/Git commands.

Requirements:

- Export the four stable identities ATLAS, CHAOS, PHOENIX, ARGUS and construct real Omega agents using `agent` from `@future-agi/omega-sdk`; use `ProviderRegistry` and actual provider APIs from `@future-agi/omega-core`.
- Responsibilities: ATLAS plans expected business behavior/invariants; CHAOS proposes only bounded approved interruptions; PHOENIX analyzes recovery; ARGUS independently verifies outcomes and evidence.
- Define strict Zod input/output contracts suitable for these roles. Validate model-produced structured data at the boundary, bound malformed-output retries, and do not persist raw prompts, raw responses, or private reasoning. Return/store digest and opaque logical references only.
- The AFTERLIFE default model remains `google/gemini-3.5-flash-lite`. Translate slash-style provider/model strings to the Omega route syntax actually required by the installed provider (`google:gemini-3.5-flash-lite`), without allowing a live call to silently fall back to OpenAI or a fixture provider.
- Keep execution modes distinct: only explicitly selected `fixture_test` and `recorded_replay` may use deterministic test/replay providers; `live` must use real Omega providers. Reject invalid mode/provider combinations.
- Add deterministic tests for identity uniqueness and responsibilities, schemas, route normalization, registry registration, and strict live-vs-test provider separation. Tests must not make provider network calls.
- Use no new dependencies. Keep exports typed and concise.
