# Public site third-party notices

The public Vite workspace uses dependencies already present in the dashboard lockfile:

- [React and React DOM](https://github.com/facebook/react) — MIT
- [Manrope via Fontsource](https://fontsource.org/fonts/manrope) — SIL Open Font License 1.1
- [Geist Mono](https://github.com/vercel/geist-font) — SIL Open Font License 1.1
- [Vite and its React plugin](https://github.com/vitejs/vite-plugin-react) — MIT, build tooling
- [TypeScript](https://github.com/microsoft/TypeScript) — Apache-2.0, build tooling

The original [Manrope](apps/site/public/licenses/manrope.txt) and
[Geist](apps/site/public/licenses/geist.txt) font license and attribution texts ship with the
static output under `licenses/`. No runtime CDN is used.

The public landing choreography is adapted from the Floo landing-scroll reference
supplied with this project. The scene artwork (`shift-sky.svg`, `shift-grass.svg`,
and `shift-rock.svg` under `apps/site/src/components/ui/`) is original vector artwork
created for AFTERLIFE. No Floo imagery, icons, or remote font files are bundled.
