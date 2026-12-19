# Product experience

The overview shows the selected run, persisted agent workflow, declared boundary coverage, evidence-backed event history, and the configured checkout topology. Use Settings to change project or run. Reading the dashboard never starts work; run starts are explicit.

The experiment view exposes evaluated invariants and attempt details. Incidents link to recorded timelines ordered by persisted sequence. The timeline can be scrubbed from the keyboard and stores the selected event in the URL. The business state at an event depends on recorded updates up to that event, not on playback speed. When both revisions have recordings, comparison matches by operation or boundary, never by timestamp.

Repairs display the verification checklist, candidate quality, and available evidence; the UI never merges a candidate. Blackout and report behavior are described in their own documents.

The default path reads the local API. The explicit `sample=1` path keeps an illustrative badge visible and disables execution and recovery commands. A test fixture run returned by the control plane is distinct from an illustrative frontend sample.
