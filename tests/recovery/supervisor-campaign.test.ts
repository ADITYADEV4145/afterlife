import { once } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { trustedChildPath } from '@afterlife/domain';
import { AfterlifeStore } from '@afterlife/storage';
import { readProcessStartTicks } from '@afterlife/supervisor';
import { afterEach, describe, expect, it } from 'vitest';

const directories: string[] = [];
const campaigns: { readonly dbPath: string; readonly campaignId: string }[] = [];
const children = new Set<ChildProcess>();
const campaignIdPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const outputs = new WeakMap<ChildProcess, string>();

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-supervisor-recovery-'));
  directories.push(directory);
  return directory;
}

function launchCli(options: {
  readonly dbPath: string;
  readonly artifactsRoot: string;
  readonly args: readonly string[];
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    PATH: trustedChildPath(),
    AFTERLIFE_DB_PATH: options.dbPath,
    AFTERLIFE_ARTIFACTS_DIR: options.artifactsRoot,
    AFTERLIFE_WORKER_LEASE_MS: '1000',
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
  };
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', resolve('apps/cli/src/bin.ts'), ...options.args],
    { cwd: resolve('.'), env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  children.add(child);
  outputs.set(child, '');
  const collect = (chunk: Buffer): void => {
    outputs.set(child, `${outputs.get(child) ?? ''}${chunk.toString('utf8')}`.slice(-40_000));
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  child.once('close', () => children.delete(child));
  return child;
}

async function waitForCampaignId(child: ChildProcess, timeoutMs = 15_000): Promise<string> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const match = (outputs.get(child) ?? '').match(campaignIdPattern);
    if (match?.[0] !== undefined) return match[0];
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Campaign process exited before announcing its ID: ${outputs.get(child)}`);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
  }
  throw new Error(`Campaign ID was not printed in time: ${outputs.get(child)}`);
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let timer: NodeJS.Timeout | undefined;
  const exit = once(child, 'close');
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`CLI process did not exit: ${outputs.get(child)}`)),
      timeoutMs
    );
  });
  try {
    await Promise.race([exit, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForWorker(dbPath: string, campaignId: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();
  const store = new AfterlifeStore(dbPath);
  try {
    while (Date.now() - startedAt < timeoutMs) {
      if ((store.listCampaignEvidence(campaignId)?.workers.length ?? 0) > 0) return;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
    }
  } finally {
    store.close();
  }
  throw new Error('Supervisor did not register a campaign worker in time.');
}

async function waitForScheduledInterruption(
  dbPath: string,
  campaignId: string,
  timeoutMs: number
): Promise<void> {
  const startedAt = Date.now();
  const store = new AfterlifeStore(dbPath);
  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (
        store
          .listCampaignEvidence(campaignId)
          ?.interruptions.some((entry) => entry.evidence.reason === 'scheduled_interruption')
      ) {
        return;
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
    }
  } finally {
    store.close();
  }
  throw new Error('Supervisor did not record a scheduled interruption in time.');
}

function startArguments(duration: string) {
  return [
    'campaign',
    'start',
    '--duration',
    duration,
    '--cycle-interval',
    '60s',
    '--mode',
    'fixture_test',
    '--roles',
    'experiment_campaign',
    '--seed',
    '7',
    '--interrupt-probability',
    '1',
    '--interrupt-delay-range',
    '100ms,100ms',
    '--max-interruptions',
    '2',
    '--max-recovery-attempts',
    '2',
  ];
}

afterEach(() => {
  for (const child of children) child.kill('SIGKILL');
  children.clear();
  for (const { dbPath, campaignId } of campaigns.splice(0)) {
    if (!dbPath || !campaignId) continue;
    const store = new AfterlifeStore(dbPath);
    try {
      for (const worker of store.listCampaignEvidence(campaignId)?.workers ?? []) {
        if (
          worker.endedAt === null &&
          readProcessStartTicks(worker.pid) === worker.processStartTicks
        ) {
          try {
            process.kill(worker.pid, 'SIGKILL');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          }
        }
      }
    } finally {
      store.close();
    }
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('supervised fixture campaign recovery', () => {
  it('recovers an interrupted run and leaves an unrelated sleep process alive', async () => {
    const directory = makeDirectory();
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsRoot = join(directory, 'artifacts');
    mkdirSync(artifactsRoot, { recursive: true });
    const unrelated = spawn('sleep', ['30'], {
      env: { PATH: trustedChildPath() },
      stdio: 'ignore',
    });
    if (unrelated.pid === undefined) throw new Error('Could not spawn unrelated sleep process.');
    children.add(unrelated);
    const campaign = launchCli({
      dbPath,
      artifactsRoot,
      args: startArguments('15s'),
    });
    const campaignId = await waitForCampaignId(campaign);
    campaigns.push({ dbPath, campaignId });
    await waitForScheduledInterruption(dbPath, campaignId, 15_000);
    expect(() => process.kill(unrelated.pid ?? -1, 0)).not.toThrow();
    await waitForExit(campaign, 85_000);
    expect(campaign.exitCode).toBe(0);

    const store = new AfterlifeStore(dbPath);
    try {
      const evidence = store.listCampaignEvidence(campaignId);
      expect(evidence).not.toBeNull();
      expect(evidence?.campaign.status).toBe('completed');
      expect(evidence?.interruptions.some((entry) => entry.outcome === 'recovered')).toBe(true);
      expect(
        evidence?.interruptions
          .filter((entry) => entry.outcome === 'recovered')
          .every((entry) => entry.repeatedCompleted?.length === 0 && entry.lostWork?.length === 0)
      ).toBe(true);
      expect(
        evidence?.workers.every((worker) => store.getRun(worker.runId)?.status === 'completed')
      ).toBe(true);
      expect(evidence?.workers.some((worker) => worker.pid === unrelated.pid)).toBe(false);
    } finally {
      store.close();
    }

    const verify = launchCli({
      dbPath,
      artifactsRoot,
      args: ['campaign', 'verify', campaignId, '--json'],
    });
    await waitForExit(verify, 15_000);
    expect(verify.exitCode).toBe(0);
    expect(outputs.get(verify)).toMatch(/"ok"\s*:\s*true/);
  }, 90_000);

  it('takes over a campaign after its supervisor is SIGKILLed and resumes it', async () => {
    const directory = makeDirectory();
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsRoot = join(directory, 'artifacts');
    mkdirSync(artifactsRoot, { recursive: true });
    const campaign = launchCli({
      dbPath,
      artifactsRoot,
      args: startArguments('12s'),
    });
    const campaignId = await waitForCampaignId(campaign);
    campaigns.push({ dbPath, campaignId });
    await waitForWorker(dbPath, campaignId, 15_000);
    campaign.kill('SIGKILL');
    await waitForExit(campaign, 5000);
    expect(campaign.signalCode).toBe('SIGKILL');

    const resumed = launchCli({
      dbPath,
      artifactsRoot,
      args: ['campaign', 'resume', campaignId, '--json'],
    });
    await waitForExit(resumed, 60_000);
    expect(resumed.exitCode).toBe(0);

    const store = new AfterlifeStore(dbPath);
    try {
      expect(store.getSupervisedCampaign(campaignId)?.status).toBe('completed');
      expect(
        store.listCampaignEvidence(campaignId)?.workers.every((worker) => worker.endedAt !== null)
      ).toBe(true);
    } finally {
      store.close();
    }

    const verify = launchCli({
      dbPath,
      artifactsRoot,
      args: ['campaign', 'verify', campaignId, '--json'],
    });
    await waitForExit(verify, 15_000);
    expect(verify.exitCode).toBe(0);
    expect(outputs.get(verify)).toMatch(/"ok"\s*:\s*true/);
  }, 90_000);
});
