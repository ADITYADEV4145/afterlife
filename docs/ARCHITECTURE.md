# Observatory architecture

See [core architecture](architecture.md) for durable workflow/storage boundaries and the [dashboard contract](dashboard-api-contract.md) for persisted projections.

React/Vite reads the loopback API. Existing routes retain their URL identifiers (for example, `?view=events` opens Black Box). Observatory clients validate endpoint payloads at the web boundary. SAMPLE mode is explicit, local and read-only; missing endpoints never fall back to mock data in a persisted run. No backend execution path was added.
