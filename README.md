# AFTERLIFE

Autonomous resilience engineering. The Phase 4 dashboard projects persisted execution evidence from the local control plane: experiments, incident time travel, candidate review, Blackout Mode, and The Morning After.

## Run the frontend

Use Node 22.18 or newer. Install with `npm ci` at the repository root, then run these commands from `apps/web`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite at http://127.0.0.1:3000 |
| `npm run typecheck` | Check strict TypeScript |
| `npm run lint` | Run ESLint |
| `npm test` | Run Vitest |
| `npm run build` | Build the production site |
| `npm run test:browser` | Run Playwright with Chrome |

The package also supports a standalone `npm install` when copied out of the workspace. Set `CHROME_EXECUTABLE` if Chrome is not in the standard Playwright location. The development server forwards same-origin `/api` requests to `http://127.0.0.1:8787` by default; `VITE_API_URL` overrides the upstream. The production host must arrange the same-origin API route separately.

Start the local control plane to use live features. Without it, the dashboard reports that the API is unavailable. Open `/?sample=1` to inspect the labeled, read-only sample. See the [API contract](docs/dashboard-api-contract.md) and [workspace status](STATUS.md).

Playwright starts a separate local Vite instance and a read-only fixture server. The server validates its JSON and event payloads with the dashboard Zod contract; it does not start or recover workers. Set `SCREENSHOT_DIR` to capture the desktop and mobile review views.
