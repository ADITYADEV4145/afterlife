# Design research

The [Linear UI redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) describes aligning labels, icons and controls across the sidebar and tabs, tightening navigation density, and testing light and dark contrast separately. For AFTERLIFE this means quiet permanent chrome, a shared vertical grid, and color reserved for selection and outcomes rather than route decoration.

[Trigger.dev](https://trigger.dev/) foregrounds individual runs, retries, and run filtering; [Langfuse’s observability docs](https://langfuse.com/docs/observability/overview) connect a trace summary to inspectable observations. AFTERLIFE separates the campaign summary from discrete evidence and links selected events to a detail view. No continuous operation duration is inferred from isolated markers.

[Raycast](https://www.raycast.com/) demonstrates keyboard-first search and navigation. AFTERLIFE uses one searchable command menu for routes and recorded entities. It does not execute campaign or worker mutations from the palette.

The secondary research pass covered the public product references from Vercel, Stripe, Notion and Sentry: project-scoped navigation, clear numeric typography, progressive disclosure, and issue-first triage are more useful here than their marketing visuals. This review used public pages and documentation, not authenticated product sessions. No third-party assets or implementation code were copied.

Keep the existing Geist fonts, virtual list and React Flow rather than adding a second component stack; CSS and a native dialog cover the new shell affordances.
