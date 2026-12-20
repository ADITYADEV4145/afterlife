# Observatory integration status

Observatory includes `devin/1797790000-phase01-integration` through `2dfab22`. Campaigns, repair history, universe comparisons, and replay bundles use the shared dashboard contracts. The persisted universe playback aligns recorded operations and displays observed versus expected final outcomes; it does not infer intermediate business states or recovery frames.

The Agent Survival and Blackout campaign control requires affirmative local-demo health, a server worker preview, an explicit acknowledgment and the typed campaign ID. HTTP 202 is acknowledgment only; HTTP 409 invalidates the preview. The supervisor checks the confirmed set again before applying the queued command. SAMPLE cannot initiate a command.

In the local fixture browser run, a confirmed command returned 202 and terminated the previewed worker. A second submission with the old preview returned 409. The replacement acquired fencing token 2 after token 1, but its persisted receipt reported `failed`; this run does not demonstrate successful post-command recovery.

See [sponsor integrations](sponsor-integrations.md) for the existing Omega, Tirion and SonarQube integrations. Observatory does not certify a new successful invocation.
