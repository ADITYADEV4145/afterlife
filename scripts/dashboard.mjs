import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const replay = process.argv.includes('--replay');
const apiPort = 8787;
const webPort = 3000;
const evidenceArchive = join(root, 'evidence/recorded/kill-run-7b87d804.tar.gz');
const replayRunId = '7b87d804-d29e-4bd8-96f5-c26676313b6b';
const tarExecutable =
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar';

let replayDirectory;
if (replay) {
  replayDirectory = await mkdtemp(join(tmpdir(), 'afterlife-dashboard-replay-'));
  try {
    const extraction = spawnSync(tarExecutable, ['-xzf', evidenceArchive, '-C', replayDirectory], {
      cwd: root,
      stdio: 'inherit',
    });
    if (extraction.status !== 0)
      throw new Error('Could not extract the recorded evidence archive.');
  } catch (error) {
    await rm(replayDirectory, { recursive: true, force: true });
    throw error;
  }
}

const dataDirectory = replay ? replayDirectory : join(root, '.afterlife');
const databasePath = join(dataDirectory, replay ? 'afterlife.sqlite' : 'dashboard.sqlite');
const artifactsPath = replay
  ? join(dataDirectory, 'artifacts')
  : join(dataDirectory, 'dashboard-artifacts');

try {
  await mkdir(dataDirectory, { recursive: true });
  await mkdir(artifactsPath, { recursive: true });
  await execFileAsync(
    process.execPath,
    [join(root, 'node_modules/typescript/bin/tsc'), '-b', 'tsconfig.json', 'apps/api'],
    {
      cwd: root,
      env: process.env,
    }
  );
} catch (error) {
  if (typeof error === 'object' && error !== null) {
    const failure = error;
    if (typeof failure.stdout === 'string') process.stdout.write(failure.stdout);
    if (typeof failure.stderr === 'string') process.stderr.write(failure.stderr);
  }
  if (replayDirectory) await rm(replayDirectory, { recursive: true, force: true });
  throw error;
}

const children = [];
let stopping = false;

function start(command, args, options) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  children.push(child);
  child.on('error', (error) => {
    console.error(error);
    void stop(1);
  });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`${command} exited (${signal ?? code ?? 'unknown'}).`);
      void stop(code ?? 1);
    }
  });
  return child;
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolveExit) => {
    const timeout = setTimeout(resolveExit, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolveExit();
    });
  });
}

async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of [...children].reverse()) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
  await Promise.all(children.map((child) => waitForExit(child, 3000)));
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  if (replayDirectory) await rm(replayDirectory, { recursive: true, force: true });
  process.exitCode = exitCode;
}

process.once('SIGINT', () => void stop(130));
process.once('SIGTERM', () => void stop(143));

async function waitForHttp(url, child, label) {
  const deadline = Date.now() + 30_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${label} exited before becoming ready.`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`${label} returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`${label} did not become ready: ${String(lastError)}`);
}

const apiUrl = `http://127.0.0.1:${apiPort}`;
const apiChild = start(process.execPath, [join(root, 'apps/api/dist/main.js')], {
  cwd: root,
  env: {
    ...process.env,
    AFTERLIFE_API_PORT: String(apiPort),
    AFTERLIFE_DB_PATH: databasePath,
    AFTERLIFE_ARTIFACTS_DIR: artifactsPath,
    AFTERLIFE_LOCAL_DEMO: replay ? 'false' : 'true',
  },
});

try {
  await waitForHttp(`${apiUrl}/api/v1/health`, apiChild, 'Dashboard API');
  const webChild = start(
    process.execPath,
    [
      join(root, 'node_modules/vite/bin/vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      String(webPort),
      '--strictPort',
    ],
    {
      cwd: join(root, 'apps/web'),
      env: { ...process.env, VITE_API_URL: apiUrl },
    }
  );
  await waitForHttp(`http://127.0.0.1:${webPort}/`, webChild, 'Dashboard web app');

  console.log(`API: http://127.0.0.1:${apiPort}`);
  console.log(
    `Dashboard: http://127.0.0.1:${webPort}${replay ? `/?view=overview&run=${replayRunId}` : '/'}`
  );
  console.log(
    replay ? 'Replay mode: read-only local demo disabled.' : 'Press Ctrl-C to stop both servers.'
  );
} catch (error) {
  console.error(error);
  await stop(1);
}
