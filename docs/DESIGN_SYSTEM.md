# Existing web design system

Observatory retains the [warm glass workspace](design/dashboard-glass.md). Playback differences are labeled in text; the Playback Stage input, elapsed bounds and textual activity list provide keyboard alternatives to dragging.

This is a description of the current dashboard styling, not a redesign proposal. The web entrypoint imports `styles.css`, `black-box.css`, `workspace.css`, `glass.css`, `brand.css`, `observatory.css`, and `dispatch.css` in that order from `apps/web/src/main.tsx`; their current tokens and selectors define the appearance.

## Surfaces and layout

The workspace is a fixed viewport shell with a sidebar, top bar, and scrollable content area. `workspace.css` supplies the dark and light token sets, spacing, typography sizes, semantic colors, and compact-layout behavior. `glass.css` adds the existing translucent warm-glass treatment: layered gradients, blurred sidebar and top bar, inset rim highlights, soft shadows, rounded panels, and responsive spacing. The Black Box stylesheet keeps its execution-line surface and paper-like report surface distinct from the rest of the workspace.

Color is tokenized through CSS custom properties for primary/surface/elevated backgrounds, selected states, borders, primary/muted/dim text, accent, and green/red/amber outcomes. The light theme is selected with `data-theme='light'`; the existing default is dark. The compact sidebar and mobile drawer are controlled by existing shell data attributes and media rules. Use these existing tokens and classes when documenting or extending a surface.

## Typography and iconography

The application imports `@fontsource-variable/manrope` in `apps/web/src/main.tsx`. `glass.css` uses Manrope Variable as the sans face. `black-box.css` declares Geist Mono for the monospaced execution surface; its stylesheet references a Geist Mono WOFF2 by a relative URL. The installed `geist` package contains the font family and reports `OFL-1.1`; the browser's resolution of that relative URL was not visually checked in this documentation task.

The sidebar “logo” is not a self-hosted brand image: `apps/web/src/ui.tsx` maps the `logo` icon name to the `Box` icon from `lucide-react`. The integration contains no separate tracked logo image. Lucide's installed package metadata reports `ISC`; see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Interaction and status styling

Existing components and classes convey system state: `Status` badges use semantic colors; fixture labels use the fixture ink token; tables and metrics use tabular numerals; focus-visible controls keep a visible outline; reduced-motion behavior is handled by the existing motion helper. Replay and operations panels reuse existing panel, row, and table classes rather than a separate visual language.

No redesign, new palette, or logo asset is introduced by this document.

## Morning Report, Dispatch, and Share Studio

Morning Report, Dispatch, and Share Studio use the existing dashboard's warm glass surfaces,
light and dark theme tokens, Manrope, Bricolage Grotesque, and Geist Mono. They reuse the pill
navigation, button, panel, and metric primitives rather than installing a separate dashboard theme.

The report puts source, outcome, and the next action first. An ordered execution line links
recorded observations to evidence. Dispatch pairs configuration with a device-width preview and
shows a distinct redacted attachment. Share Studio reuses the existing shell, panels, controls,
and focus treatment. Its social cards place the source label at the top; the morning card uses
the existing paper-like report surface. On narrow screens the panels stack; hover is not required
to see actions or labels.

## Public launch site

The standalone site uses a warm glass rail, an execution line, and mint/peach outcome colors.
Statuses also have text labels. The intro and anchor movement respect reduced motion; on narrow
screens the story rail becomes a chapter index above the story, without scaled text. The source
label stays visible in the replay card and evidence surface.

Manrope and Geist Mono are delivered directly by the built app. The illustration and marks are
original SVG/CSS; no runtime CDN, stock art, tracking, or remote font is required.
