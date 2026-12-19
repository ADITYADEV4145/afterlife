# Product experience

The overview shows the selected run, persisted agent workflow, declared boundary coverage, evidence-backed event history, and the configured checkout topology. Use Settings to change project or run. Reading the dashboard never starts work; run starts are explicit.

The experiment matrix groups persisted outcomes by scenario and invariant, with filters for boundary, class, agent run, revision, invariant, outcome and recorded reproduction frequency. Selecting a cell shows its evaluation, attempts and snapshot differences when available. The incident explorer filters and sorts reports and keeps the selected incident in the URL. Recorded timelines are ordered by persisted sequence. The timeline can be scrubbed from the keyboard and stores the selected event in the URL. Business state at an event depends on recorded updates up to that event, not on playback speed. When both revisions have recordings, comparison matches by operation or boundary, never by timestamp.

The Black Box execution line breaks on a recorded interruption and resumes on recorded recovery. Green requires a resolution event with evidence. The Agent Topology separates configured roles and dependencies from persisted agent observations.

Repairs display the verification checklist, candidate quality, and available evidence; the UI never merges a candidate. Blackout and report behavior are described in their own documents.

The default path reads the local API. The explicit `sample=1` path keeps an illustrative badge visible and disables execution and recovery commands. A test fixture run returned by the control plane is distinct from an illustrative frontend sample.
