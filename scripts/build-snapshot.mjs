import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const webRoot = resolve(root, 'apps/web');

process.env.VITE_AFTERLIFE_SNAPSHOT = '1';
await execFileAsync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc')], {
  cwd: webRoot,
  env: process.env,
});
await build({ configFile: resolve(webRoot, 'vite.config.ts'), root: webRoot });
