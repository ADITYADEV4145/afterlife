# Third-party notices

The versions below are from `package-lock.json`; the license values are the `license` fields read from the installed `node_modules/<package>/package.json` files. The table is the installed external production dependency closure from `npm ls --omit=dev --all --parseable` (56 external package entries; duplicate package names at different versions are shown separately). Internal `@afterlife/*` workspace packages are excluded and are covered by the repository's [MIT license](LICENSE). This inventory reports package metadata; it is not a substitute for reviewing the complete license text or upstream terms for a distribution.

## External production dependencies

| Package                             | Version  | `license` field                                                    |
| ----------------------------------- | -------- | ------------------------------------------------------------------ |
| `@fontsource-variable/manrope`      | `5.3.2`  | `OFL-1.1`                                                          |
| `@future-agi/omega-core`            | `1.3.0`  | `Apache-2.0`                                                       |
| `@future-agi/omega-memory`          | `1.3.0`  | `Apache-2.0`                                                       |
| `@future-agi/omega-sdk`             | `1.3.0`  | `Apache-2.0`                                                       |
| `@future-agi/omega-studio-protocol` | `1.3.0`  | `Apache-2.0`                                                       |
| `@gsap/react`                       | `2.1.2`  | `SEE LICENSE AT https://gsap.com/standard-license`                 |
| `@react-email/render`               | `2.3.2`  | `MIT`                                                              |
| `@selderee/plugin-htmlparser2`      | `0.12.0` | `MIT`                                                              |
| `@tanstack/react-virtual`           | `3.15.4` | `MIT`                                                              |
| `@tanstack/virtual-core`            | `3.22.2` | `MIT`                                                              |
| `@types/d3-color`                   | `3.1.3`  | `MIT`                                                              |
| `@types/d3-drag`                    | `3.0.7`  | `MIT`                                                              |
| `@types/d3-interpolate`             | `3.0.4`  | `MIT`                                                              |
| `@types/d3-selection`               | `3.0.14` | `MIT`                                                              |
| `@types/d3-transition`              | `3.0.9`  | `MIT`                                                              |
| `@types/d3-zoom`                    | `3.0.9`  | `MIT`                                                              |
| `@types/react`                      | `19.3.4` | `MIT`                                                              |
| `@types/react-dom`                  | `19.3.0` | `MIT`                                                              |
| `@xyflow/react`                     | `13.1.0` | `MIT`                                                              |
| `@xyflow/system`                    | `1.0.2`  | `MIT`                                                              |
| `classcat`                          | `5.0.5`  | `MIT`                                                              |
| `csstype`                           | `3.2.4`  | `MIT`                                                              |
| `d3-color`                          | `3.1.1`  | `ISC`                                                              |
| `d3-dispatch`                       | `3.0.2`  | `ISC`                                                              |
| `d3-drag`                           | `3.0.1`  | `ISC`                                                              |
| `d3-ease`                           | `3.0.2`  | `BSD-3-Clause`                                                     |
| `d3-interpolate`                    | `3.0.2`  | `ISC`                                                              |
| `d3-selection`                      | `3.0.1`  | `ISC`                                                              |
| `d3-timer`                          | `3.0.2`  | `ISC`                                                              |
| `d3-transition`                     | `3.0.2`  | `ISC`                                                              |
| `d3-zoom`                           | `3.0.1`  | `ISC`                                                              |
| `deepmerge-ts`                      | `8.0.2`  | `BSD-3-Clause`                                                     |
| `dom-serializer`                    | `2.0.0`  | `MIT`                                                              |
| `domelementtype`                    | `2.3.0`  | `BSD-2-Clause`                                                     |
| `domhandler`                        | `5.0.3`  | `BSD-2-Clause`                                                     |
| `domutils`                          | `3.2.2`  | `BSD-2-Clause`                                                     |
| `entities`                          | `4.5.0`  | `BSD-2-Clause`                                                     |
| `entities`                          | `7.0.1`  | `BSD-2-Clause`                                                     |
| `geist`                             | `1.10.0` | `OFL-1.1`                                                          |
| `gsap`                              | `3.15.1` | `Standard 'no charge' license: https://gsap.com/standard-license.` |
| `html-to-text`                      | `10.0.1` | `MIT`                                                              |
| `html5parser`                       | `3.0.1`  | `MIT`                                                              |
| `htmlparser2`                       | `10.1.0` | `MIT`                                                              |
| `leac`                              | `0.7.0`  | `MIT`                                                              |
| `lucide-react`                      | `1.94.0` | `ISC`                                                              |
| `nodemailer`                        | `10.6.8` | `MIT-0`                                                            |
| `parseley`                          | `0.13.1` | `MIT`                                                              |
| `peberminta`                        | `0.10.1` | `MIT`                                                              |
| `prettier`                          | `3.10.3` | `MIT`                                                              |
| `react`                             | `19.3.1` | `MIT`                                                              |
| `react-compiler-runtime`            | `1.0.0`  | `MIT`                                                              |
| `react-dom`                         | `19.3.1` | `MIT`                                                              |
| `scheduler`                         | `0.28.0` | `MIT`                                                              |
| `selderee`                          | `0.12.1` | `MIT`                                                              |
| `zod`                               | `4.6.7`  | `MIT`                                                              |
| `zustand`                           | `5.1.0`  | `MIT`                                                              |

`@gsap/react` and `gsap` report GSAP's standard license URL rather than an SPDX identifier. Review that upstream license before redistributing the corresponding components; the metadata field itself is reproduced above.

## Fonts and logos

- **Manrope Variable:** imported by `apps/web/src/main.tsx` from `@fontsource-variable/manrope`; the package reports `OFL-1.1`.
- **Geist Mono:** declared by `apps/web/src/black-box.css` and supplied by the installed `geist` package; the package reports `OFL-1.1`. The stylesheet's relative font URL was not browser-verified as part of the documentation task.
- **Dashboard icon:** the current `logo` icon maps to Lucide's `Box` icon in `apps/web/src/ui.tsx`, not to a self-hosted logo asset. `lucide-react` reports `ISC`. No standalone tracked logo image was found in the integration checkout.
- **Project code:** repository-owned code is distributed under the terms in [LICENSE](LICENSE).

## SQLite

Storage uses Node's built-in `node:sqlite`; it is not a separately installed npm package. The installed tooling inventory in `/home/ubuntu/baseline/versions.txt` records that `sqlite3` and `better-sqlite3` are not installed.

## Public site and artwork

The static site uses React and React DOM, Manrope, and Geist Mono already listed above. Vite and
its React plugin are MIT-licensed build tools; TypeScript is Apache-2.0-licensed build tooling.
The original [Manrope](apps/site/public/licenses/manrope.txt) and
[Geist](apps/site/public/licenses/geist.txt) license and attribution texts ship with the static
output under `licenses/`. No runtime CDN is used.

The public landing choreography is adapted from the Floo landing-scroll reference supplied with
this project. The scene artwork (`shift-sky.svg`, `shift-grass.svg`, and `shift-rock.svg` under
`apps/site/src/components/ui/`) is original vector artwork created for AFTERLIFE. No Floo imagery,
icons, or remote font files are bundled. The dashboard continues to use Lucide's `Box` icon rather
than a separate tracked logo image.
