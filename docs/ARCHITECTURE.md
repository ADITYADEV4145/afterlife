# Architecture

See [existing workspace architecture](architecture.md) for Omega, storage, worker and CLI boundaries.

The loopback API projects persisted records into `Report.handover`, a versioned, Zod-validated Dispatch payload with explicit evidence source and nullable measured quantities. The legacy morning-report fields remain for compatibility. The dashboard, deterministic text renderer, provider previews and SVG exports consume the handover; PUBLIC output is restricted to source, outcome and selected aggregates.

The Dispatch provider interface is independent of the dashboard. The SQLite outbox is a storage and processing component, not an active scheduler or a public delivery API. It keys work by report, destination, channel, schema version and purpose, claims a row before requesting delivery, and holds ambiguous outcomes pending reconciliation rather than guessing. Existing CLI `notify` is unchanged.
