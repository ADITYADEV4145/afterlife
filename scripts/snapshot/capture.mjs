import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const archive = join(root, 'evidence/recorded/kill-run-7b87d804.tar.gz');
const outputDirectory = join(root, 'apps/web/public/snapshot');
const runId = '7b87d804-d29e-4bd8-96f5-c26676313b6b';
const campaignId = '439c7d24-dbc6-4247-b98d-29165d543ab7';
const receiptId = '39f3f02f-4f33-44f0-b82f-8638ab7ff6ff';
const expectedEvidenceSha256 = 'd075340189733bca3b7d0abd3d7c2e717ff8b4c910710805f6d442baf5543482';
const sourceCommit = '40e1f6e';
const apiPort = Number(process.env.AFTERLIFE_SNAPSHOT_API_PORT ?? 18787);
const webPort = Number(process.env.AFTERLIFE_SNAPSHOT_WEB_PORT ?? 13000);
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;
const children = [];
const responseTasks = new Set();
const pendingApiRequests = new Set();
const captureErrors = [];
const responses = {};
const responseBodies = new Map();
const viewsByKey = new Map();
let currentView = 'startup';
let lastApiRequestAt = Date.now();
let shutdownPromise;
let activeBrowser;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function start(command, args, options) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  children.push(child);
  child.on('error', (error) => captureErrors.push(error));
  child.on('exit', (code, signal) => {
    if (code !== 0 && !shutdownPromise) {
      captureErrors.push(
        new Error(`${command} exited unexpectedly (${signal ?? code ?? 'unknown'}).`)
      );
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

async function stopChildren() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    for (const child of [...children].reverse()) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
    await Promise.all(children.map((child) => waitForExit(child, 3000)));
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  })();
  return shutdownPromise;
}

process.once('SIGINT', () => {
  process.exitCode = 130;
  void activeBrowser?.close().finally(() => stopChildren());
});
process.once('SIGTERM', () => {
  process.exitCode = 143;
  void activeBrowser?.close().finally(() => stopChildren());
});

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
    await delay(250);
  }
  throw new Error(`${label} did not become ready: ${String(lastError)}`);
}

function recordResponse(response, view) {
  const request = response.request();
  if (request.method() !== 'GET') return;
  const url = new URL(response.url());
  if (url.origin !== webUrl || !url.pathname.startsWith('/api/v1/')) return;
  if (request.resourceType() === 'eventsource') return;

  const key = url.pathname + url.search;
  const task = (async () => {
    const body = await response.body();
    const contentType = response.headers()['content-type'] ?? 'application/octet-stream';
    const views = viewsByKey.get(key) ?? new Set();
    views.add(view);
    viewsByKey.set(key, views);
    const existing = responseBodies.get(key);
    if (existing) {
      if (
        existing.status !== response.status() ||
        existing.contentType !== contentType ||
        !existing.body.equals(body)
      ) {
        throw new Error(`Repeated GET ${key} returned different response data during capture.`);
      }
      return;
    }

    const bodyFile = sha256(key);
    await writeFile(join(outputDirectory, bodyFile), body);
    responseBodies.set(key, { body, contentType, status: response.status() });
    responses[key] = {
      status: response.status(),
      contentType,
      bodyFile,
    };
  })();

  responseTasks.add(task);
  void task.catch((error) => captureErrors.push(error)).finally(() => responseTasks.delete(task));
}

async function waitForApiQuiet() {
  const deadline = Date.now() + 15_000;
  while (pendingApiRequests.size > 0 || Date.now() - lastApiRequestAt < 400) {
    if (Date.now() >= deadline) {
      const pending = [...pendingApiRequests]
        .map((request) => `${request.method()} ${request.url()} (${request.resourceType()})`)
        .join(', ');
      throw new Error(`The dashboard API did not become idle. Pending: ${pending}`);
    }
    await delay(50);
  }
  while (responseTasks.size > 0) await Promise.all([...responseTasks]);
  if (captureErrors.length > 0) throw captureErrors[0];
}

async function captureArtifacts(page) {
  const links = await page
    .locator('a[href*="/api/v1/"][href*="/artifacts/"]')
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute('href')).filter((href) => href !== null)
    );
  const uniqueLinks = [...new Set(links)];
  if (uniqueLinks.length === 0) return;
  await page.evaluate(async (hrefs) => {
    await Promise.all(
      hrefs.map(async (href) => {
        const response = await fetch(href);
        await response.arrayBuffer();
      })
    );
  }, uniqueLinks);
  await waitForApiQuiet();
}

async function main() {
  const evidence = await readFile(archive);
  const evidenceSha256 = sha256(evidence);
  if (evidenceSha256 !== expectedEvidenceSha256) {
    throw new Error(`Recorded evidence SHA-256 did not match: ${evidenceSha256}`);
  }

  const tempDirectory = await mkdtemp(join(tmpdir(), 'afterlife-snapshot-capture-'));
  let browser;
  try {
    await execFileAsync('tar', ['-xzf', archive, '-C', tempDirectory], { cwd: root });
    await rm(outputDirectory, { recursive: true, force: true });
    await mkdir(outputDirectory, { recursive: true });
    await execFileAsync(
      process.execPath,
      [join(root, 'node_modules/typescript/bin/tsc'), '-b', 'tsconfig.json', 'apps/api'],
      { cwd: root, env: process.env }
    );

    const apiChild = start(process.execPath, [join(root, 'apps/api/dist/main.js')], {
      cwd: root,
      env: {
        ...process.env,
        AFTERLIFE_API_PORT: String(apiPort),
        AFTERLIFE_DB_PATH: join(tempDirectory, 'afterlife.sqlite'),
        AFTERLIFE_ARTIFACTS_DIR: join(tempDirectory, 'artifacts'),
        AFTERLIFE_LOCAL_DEMO: 'false',
      },
    });
    await waitForHttp(`${apiUrl}/api/v1/health`, apiChild, 'Snapshot API');

    const webEnv = {
      ...process.env,
      VITE_API_URL: apiUrl,
      VITE_AFTERLIFE_CAPTURE: '1',
      VITE_AFTERLIFE_SNAPSHOT: '0',
    };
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
      { cwd: join(root, 'apps/web'), env: webEnv }
    );
    await waitForHttp(`${webUrl}/`, webChild, 'Snapshot web app');

    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}),
    });
    activeBrowser = browser;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin === webUrl && url.pathname.startsWith('/api/v1/')) {
        lastApiRequestAt = Date.now();
        pendingApiRequests.add(request);
      }
    });
    const finishApiRequest = (request) => {
      if (pendingApiRequests.delete(request)) lastApiRequestAt = Date.now();
    };
    page.on('requestfinished', finishApiRequest);
    page.on('requestfailed', finishApiRequest);
    page.on('response', (response) => recordResponse(response, currentView));

    const incidentKey = `/api/v1/runs/${runId}/incidents`;
    const eventsKey = `/api/v1/runs/${runId}/events`;
    const views = [
      ['overview', 'Overview'],
      ['campaigns', 'Campaigns'],
      ['replay', 'Execution Replay'],
      ['incidents', 'Incidents'],
      ['repairs', 'Repairs'],
      ['agents', 'Agent Survival'],
      ['events', 'Black Box'],
      ['blackout', 'Blackout'],
      ['report', 'Morning Reports'],
      ['dispatch', 'Dispatch'],
    ];
    let incidentId;
    let eventId;

    for (const [view, label] of views) {
      currentView = label;
      if (view === 'replay' && incidentId === undefined) {
        const incidentBody = responseBodies.get(incidentKey)?.body;
        if (incidentBody) {
          const incidentData = JSON.parse(incidentBody.toString('utf8'));
          const candidateId = incidentData.items?.[0]?.id;
          if (typeof candidateId === 'string') incidentId = candidateId;
        }
      }
      if (eventId === undefined) {
        const eventBody = responseBodies.get(eventsKey)?.body;
        if (eventBody) {
          const eventData = JSON.parse(eventBody.toString('utf8'));
          const candidateId = eventData.items?.find(
            (event) => typeof event.evidence === 'string'
          )?.id;
          if (typeof candidateId === 'string') eventId = candidateId;
        }
      }
      const url = new URL(webUrl);
      url.searchParams.set('view', view);
      url.searchParams.set('run', runId);
      if (view === 'replay' && incidentId !== undefined) url.searchParams.set('id', incidentId);
      if ((view === 'overview' || view === 'events') && eventId !== undefined)
        url.searchParams.set('event', eventId);
      const summaryPath = `/api/v1/runs/${runId}/summary`;
      const summaryResponse = page.waitForResponse(
        (response) => {
          const responseUrl = new URL(response.url());
          return responseUrl.origin === webUrl && responseUrl.pathname === summaryPath;
        },
        { timeout: 15_000 }
      );
      await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
      await summaryResponse;
      await page.waitForFunction((expectedView) => {
        return document.querySelector('#content')?.dataset.recorderView === expectedView;
      }, view);
      await waitForApiQuiet();

      if (view === 'repairs') {
        const inspectDiff = page.getByRole('button', { name: 'Inspect source diff' }).first();
        if (await inspectDiff.count()) {
          await inspectDiff.click();
          await waitForApiQuiet();
        }
      }
      await captureArtifacts(page);
    }

    const health = JSON.parse(
      responseBodies.get('/api/v1/health')?.body.toString('utf8') ?? 'null'
    );
    const summary = JSON.parse(
      responseBodies.get(`/api/v1/runs/${runId}/summary`)?.body.toString('utf8') ?? 'null'
    );
    const receiptList = JSON.parse(
      responseBodies.get(`/api/v1/runs/${runId}/receipts`)?.body.toString('utf8') ?? 'null'
    );
    if (health?.localDemoEnabled !== false || health?.runCreationEnabled !== false) {
      throw new Error('Snapshot API must have local demo and run creation disabled.');
    }
    if (summary?.id !== runId || summary?.mode !== 'fixture_test') {
      throw new Error('Snapshot API did not serve the expected FIXTURE_TEST run.');
    }
    if (!receiptList?.items?.some((receipt) => receipt.id === receiptId)) {
      throw new Error('Snapshot API did not serve the expected recovery receipt.');
    }

    const combinedBranchCommit = (
      await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root })
    ).stdout.trim();
    const capture = {
      runId,
      campaignId,
      receiptId,
      evidenceSha256,
      sourceCommit,
      combinedBranchCommit,
      capturedAt: new Date().toISOString(),
    };
    await writeFile(
      join(outputDirectory, 'manifest.json'),
      `${JSON.stringify({ capture, responses }, null, 2)}\n`
    );
    console.log(`Captured ${Object.keys(responses).length} unique GET /api/v1 responses.`);
    for (const [key, viewSet] of viewsByKey) {
      console.log(`${[...viewSet].join(', ')}: ${key}`);
    }
  } finally {
    if (browser) await browser.close();
    activeBrowser = undefined;
    await stopChildren();
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  await stopChildren();
}
