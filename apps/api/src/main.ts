import { dirname, join, resolve } from 'node:path';
import { createDashboardApi } from './server.js';

const db = resolve(process.env.AFTERLIFE_DB_PATH ?? '.afterlife/afterlife.sqlite');
const artifacts = resolve(process.env.AFTERLIFE_ARTIFACTS_DIR ?? join(dirname(db), 'artifacts'));
const port = Number(process.env.AFTERLIFE_API_PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Invalid AFTERLIFE_API_PORT');
const api = createDashboardApi(db, artifacts);
api.server.listen(port, '127.0.0.1', () =>
  console.log(`Dashboard API listening at http://127.0.0.1:${port}`)
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void api.close());
