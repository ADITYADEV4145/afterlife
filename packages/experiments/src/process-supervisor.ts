import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { trustedChildPath } from '@afterlife/domain';
import {
  checkoutBoundaryIdSchema,
  type CheckoutBoundaryId,
  type CheckoutVariant,
} from './contract.js';
import {
  checkoutFixtureProcessEntry,
  checkoutFixtureRoot,
  loadCheckoutFixtureManifest,
} from './fixture-manifest.js';
import type { CheckoutSnapshot } from './evaluation.js';
import {
  type AfterlifeStore,
  type ExperimentCaseAttemptRecord,
  type ExperimentOwnedProcessRecord,
} from '@afterlife/storage';
import { z } from 'zod';

const fixtureResponseSchema = z
  .object({
    status: z.enum(['completed', 'rejected', 'cancelled', 'failed']),
    orderId: z.string().nullable(),
    paymentOperationId: z.string().nullable(),
    reason: z.string().nullable(),
  })
  .strict();

const fixtureMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('hello'),
      fixtureId: z.literal('checkout'),
      variant: z.enum(['reference', 'seeded_teaching']),
      experimentId: z.string().regex(/^[a-f0-9]{64}$/),
      attemptId: z.string().uuid(),
      ownerToken: z.string().uuid(),
      pid: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal('boundary'),
      fixtureId: z.literal('checkout'),
      variant: z.enum(['reference', 'seeded_teaching']),
      experimentId: z.string().regex(/^[a-f0-9]{64}$/),
      attemptId: z.string().uuid(),
      ownerToken: z.string().uuid(),
      boundaryId: z.string(),
      pid: z.number().int().positive(),
      observedAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      type: z.literal('result'),
      experimentId: z.string().regex(/^[a-f0-9]{64}$/),
      attemptId: z.string().uuid(),
      requestId: z.string().min(1),
      response: fixtureResponseSchema,
      completedAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      experimentId: z.string().regex(/^[a-f0-9]{64}$/),
      attemptId: z.string().uuid(),
      message: z.string().min(1).max(300),
      database: z.enum(['app', 'ledger']).optional(),
      operation: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,99}$/)
        .optional(),
      sqliteErrorCode: z.number().int().optional(),
      sqliteErrorString: z.string().max(300).optional(),
    })
    .strict(),
]);

type FixtureMessage = z.infer<typeof fixtureMessageSchema>;
export type FixtureResponse = z.infer<typeof fixtureResponseSchema>;
type FixtureErrorMessage = Extract<FixtureMessage, { readonly type: 'error' }>;

export interface FixtureProcessErrorDetails {
  readonly database?: 'app' | 'ledger';
  readonly operation?: string;
  readonly sqliteErrorCode?: number;
  readonly sqliteErrorString?: string;
}

export class FixtureProcessError extends Error implements FixtureProcessErrorDetails {
  public readonly database?: 'app' | 'ledger';
  public readonly operation?: string;
  public readonly sqliteErrorCode?: number;
  public readonly sqliteErrorString?: string;

  public constructor(message: string, details: FixtureProcessErrorDetails = {}) {
    super(message);
    this.name = 'FixtureProcessError';
    if (details.database !== undefined) this.database = details.database;
    if (details.operation !== undefined) this.operation = details.operation;
    if (details.sqliteErrorCode !== undefined) this.sqliteErrorCode = details.sqliteErrorCode;
    if (details.sqliteErrorString !== undefined) {
      this.sqliteErrorString = details.sqliteErrorString;
    }
  }
}

export interface FixtureProcessRequest {
  readonly variant: CheckoutVariant;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly attemptDirectory: string;
  readonly appDatabasePath: string;
  readonly ledgerDatabasePath: string;
  readonly intentId: string;
  readonly requestId: string;
  readonly customerId: string;
  readonly sku: 'synthetic-widget';
  readonly quantity: number;
  readonly scenario:
    | 'normal_success'
    | 'rejected_insufficient_inventory'
    | 'independent_intents'
    | 'single_intent_duplicate'
    | 'cancel_before_payment';
}

export type FixtureBoundaryDecision = 'continue' | 'interrupt';

export interface FixtureRequestRun {
  readonly response: FixtureResponse | null;
  readonly interruptedAt: CheckoutBoundaryId | null;
  readonly observedBoundaryIds: readonly CheckoutBoundaryId[];
  readonly completedAt: string | null;
}

export interface RunFixtureRequestOptions {
  readonly store: AfterlifeStore;
  readonly runId: string;
  readonly attempt: ExperimentCaseAttemptRecord;
  readonly ownerId: string;
  readonly request: FixtureProcessRequest;
  readonly fixtureRoot?: string;
  readonly maxDurationMs: number;
  readonly signal?: AbortSignal;
  readonly onStarted?: () => Promise<void>;
  readonly onBoundary: (
    boundary: CheckoutBoundaryId,
    observedAt: string,
    pid: number
  ) => Promise<FixtureBoundaryDecision>;
}

function sanitizedMessage(message: string, attemptDirectory: string): string {
  return message.replaceAll(attemptDirectory, '[attempt]').slice(0, 300);
}

export function fixtureProcessErrorFromMessage(
  message: FixtureErrorMessage,
  attemptDirectory: string
): FixtureProcessError {
  return new FixtureProcessError(sanitizedMessage(message.message, attemptDirectory), {
    ...(message.database === undefined ? {} : { database: message.database }),
    ...(message.operation === undefined ? {} : { operation: message.operation }),
    ...(message.sqliteErrorCode === undefined ? {} : { sqliteErrorCode: message.sqliteErrorCode }),
    ...(message.sqliteErrorString === undefined
      ? {}
      : { sqliteErrorString: sanitizedMessage(message.sqliteErrorString, attemptDirectory) }),
  });
}

function writeSupervisorDecision(
  child: ChildProcessWithoutNullStreams,
  decision: 'continue' | 'stop'
): void {
  if (!child.stdin.destroyed) {
    child.stdin.write(`${JSON.stringify({ type: decision })}\n`);
  }
}

function assertOwnedMessage(
  message: FixtureMessage,
  expected: {
    readonly variant: CheckoutVariant;
    readonly experimentId: string;
    readonly attemptId: string;
    readonly ownerToken: string;
    readonly pid: number;
  }
): void {
  if (
    message.experimentId !== expected.experimentId ||
    message.attemptId !== expected.attemptId ||
    ('variant' in message && message.variant !== expected.variant) ||
    ('ownerToken' in message && message.ownerToken !== expected.ownerToken) ||
    ('pid' in message && message.pid !== expected.pid)
  ) {
    throw new Error('Fixture process handshake did not match the active experiment owner.');
  }
}

async function waitForExit(
  child: ChildProcessWithoutNullStreams,
  maxWaitMs: number
): Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode, signal: child.signalCode };
  }
  return await new Promise((resolveExit, rejectExit) => {
    const timeout = setTimeout(() => {
      child.off('exit', handleExit);
      rejectExit(new Error('Owned fixture process did not exit within the cleanup bound.'));
    }, maxWaitMs);
    const handleExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timeout);
      resolveExit({ code, signal });
    };
    child.once('exit', handleExit);
  });
}

function event(
  store: AfterlifeStore,
  attemptId: string,
  eventType: string,
  payload: Record<string, unknown>,
  occurredAt = new Date().toISOString()
): void {
  store.appendExperimentCaseEvent({
    eventId: randomUUID(),
    attemptId,
    occurredAt,
    eventType,
    payload,
  });
}

export async function runFixtureRequest(
  options: RunFixtureRequestOptions
): Promise<FixtureRequestRun> {
  if (options.signal?.aborted) {
    throw new Error('Fixture request was cancelled before process start.');
  }
  const fixtureRoot =
    options.fixtureRoot === undefined
      ? checkoutFixtureRoot()
      : checkoutFixtureRoot(options.fixtureRoot);
  if (options.fixtureRoot !== undefined) {
    loadCheckoutFixtureManifest(fixtureRoot);
  }
  const executablePath = checkoutFixtureProcessEntry(fixtureRoot);
  if (!existsSync(executablePath)) {
    throw new Error('The registered checkout fixture process has not been built.');
  }
  const ownerToken = randomUUID();
  const child = spawn(process.execPath, [executablePath], {
    cwd: fixtureRoot,
    env: {
      PATH: trustedChildPath(),
      AFTERLIFE_FIXTURE_OWNER_TOKEN: ownerToken,
    },
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const childPid = child.pid;
  if (childPid === undefined) {
    throw new Error('Fixture child did not receive a process identifier.');
  }
  options.store.registerExperimentOwnedProcess({
    attemptId: options.attempt.attemptId,
    pid: childPid,
    ownerToken,
    executablePath,
  });
  event(options.store, options.attempt.attemptId, 'fixture_process_started', {
    pid: childPid,
    fixtureId: 'checkout',
    variant: options.request.variant,
    experimentId: options.request.experimentId,
  });

  const stdoutLines = createInterface({ input: child.stdout });
  const stderrChunks: Buffer[] = [];
  let stderrSize = 0;
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderrSize < 1024) {
      const bounded = chunk.subarray(0, 1024 - stderrSize);
      stderrChunks.push(bounded);
      stderrSize += bounded.byteLength;
    }
  });

  const command = {
    operation: 'checkout',
    fixtureId: 'checkout',
    variant: options.request.variant,
    experimentId: options.request.experimentId,
    attemptId: options.request.attemptId,
    ownerToken,
    attemptDirectory: options.request.attemptDirectory,
    appDatabasePath: options.request.appDatabasePath,
    ledgerDatabasePath: options.request.ledgerDatabasePath,
    intentId: options.request.intentId,
    requestId: options.request.requestId,
    customerId: options.request.customerId,
    sku: options.request.sku,
    quantity: options.request.quantity,
    scenario: options.request.scenario,
  };
  child.stdin.write(`${JSON.stringify(command)}\n`);

  let helloSeen = false;
  let exitObserved = false;
  child.once('exit', () => {
    exitObserved = true;
  });
  const observedBoundaryIds: CheckoutBoundaryId[] = [];
  let result: FixtureRequestRun | undefined;
  const timeout = setTimeout(() => {
    child.kill('SIGKILL');
  }, options.maxDurationMs);
  const abort = () => child.kill('SIGKILL');
  options.signal?.addEventListener('abort', abort, { once: true });

  try {
    for await (const line of stdoutLines) {
      const message = fixtureMessageSchema.parse(JSON.parse(line) as unknown);
      assertOwnedMessage(message, {
        variant: options.request.variant,
        experimentId: options.request.experimentId,
        attemptId: options.request.attemptId,
        ownerToken,
        pid: childPid,
      });
      if (message.type === 'hello') {
        if (helloSeen) {
          throw new Error('Fixture process sent more than one ownership handshake.');
        }
        helloSeen = true;
        event(options.store, options.attempt.attemptId, 'fixture_process_authenticated', {
          pid: childPid,
          fixtureId: message.fixtureId,
          experimentId: message.experimentId,
        });
        await options.onStarted?.();
        continue;
      }
      if (!helloSeen) {
        throw new Error('Fixture process reported work before its ownership handshake.');
      }
      if (message.type === 'boundary') {
        const boundary = checkoutBoundaryIdSchema.parse(message.boundaryId);
        const experimentCase = options.store.getExperimentCase(options.request.experimentId);
        const attempt = options.store.getExperimentCaseAttempt(options.attempt.attemptId);
        const registeredProcess = options.store
          .listActiveExperimentOwnedProcesses(options.runId)
          .find((entry) => entry.attemptId === options.attempt.attemptId && entry.pid === childPid);
        if (
          experimentCase?.activeAttemptId !== options.attempt.attemptId ||
          attempt?.ownerId !== options.ownerId ||
          registeredProcess?.ownerToken !== ownerToken
        ) {
          throw new Error('Boundary report is not owned by the active experiment attempt.');
        }
        observedBoundaryIds.push(boundary);
        event(
          options.store,
          options.attempt.attemptId,
          'fixture_boundary_observed',
          {
            boundaryId: boundary,
            pid: childPid,
            observedAt: message.observedAt,
          },
          message.observedAt
        );
        const decision = await options.onBoundary(boundary, message.observedAt, childPid);
        if (decision === 'interrupt') {
          event(
            options.store,
            options.attempt.attemptId,
            'fixture_process_interrupted',
            { signal: 'SIGKILL', boundaryId: boundary, pid: childPid },
            message.observedAt
          );
          child.kill('SIGKILL');
          await waitForExit(child, 3000);
          options.store.markExperimentOwnedProcessStopped(options.attempt.attemptId, childPid);
          result = {
            response: null,
            interruptedAt: boundary,
            observedBoundaryIds,
            completedAt: null,
          };
          break;
        }
        writeSupervisorDecision(child, 'continue');
        continue;
      }
      if (message.type === 'error') {
        throw fixtureProcessErrorFromMessage(message, options.request.attemptDirectory);
      }
      result = {
        response: message.response,
        interruptedAt: null,
        observedBoundaryIds,
        completedAt: message.completedAt,
      };
      event(
        options.store,
        options.attempt.attemptId,
        'fixture_request_completed',
        {
          requestId: message.requestId,
          response: message.response,
          completedAt: message.completedAt,
        },
        message.completedAt
      );
      break;
    }
    if (result === undefined) {
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      throw new Error(
        sanitizedMessage(
          stderr.trim() || 'Fixture process exited without a terminal result.',
          options.request.attemptDirectory
        )
      );
    }
    if (!result.interruptedAt) {
      await waitForExit(child, 3000);
    }
    return result;
  } catch (error) {
    if (!exitObserved) {
      child.kill('SIGKILL');
      await waitForExit(child, 3000).catch(() => undefined);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
    stdoutLines.close();
    if (child.exitCode !== null || child.signalCode !== null) {
      options.store.markExperimentOwnedProcessStopped(options.attempt.attemptId, childPid);
    }
  }
}

export class TwoRequestBoundaryBarrier {
  private readonly arrivals = new Set<number>();
  private readyResolve: (() => void) | undefined;
  private readyReject: ((error: Error) => void) | undefined;
  private secondResolve: (() => void) | undefined;
  private secondReject: ((error: Error) => void) | undefined;
  private readonly ready = new Promise<void>((resolveReady, rejectReady) => {
    this.readyResolve = resolveReady;
    this.readyReject = rejectReady;
  });
  private readonly secondRelease = new Promise<void>((resolveSecond, rejectSecond) => {
    this.secondResolve = resolveSecond;
    this.secondReject = rejectSecond;
  });

  public async arrive(requestIndex: number): Promise<void> {
    if (requestIndex !== 0 && requestIndex !== 1) {
      throw new Error('Synchronized double-submit requires two registered request indexes.');
    }
    this.arrivals.add(requestIndex);
    if (this.arrivals.size === 2) this.readyResolve?.();
    await this.ready;
    if (requestIndex === 1) await this.secondRelease;
  }

  public async waitForBoth(): Promise<void> {
    await this.ready;
  }

  public releaseSecond(): void {
    this.secondResolve?.();
  }

  public fail(error: unknown): void {
    const failure =
      error instanceof Error ? error : new Error('Concurrent fixture request failed.');
    this.readyReject?.(failure);
    this.secondReject?.(failure);
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') {
      return false;
    }
    throw error;
  }
}

function verifyLinuxProcessOwner(record: ExperimentOwnedProcessRecord): boolean {
  const processDirectory = `/proc/${record.pid}`;
  if (!existsSync(processDirectory)) {
    return false;
  }
  const expectedNode = realpathSync(process.execPath);
  const actualExecutable = realpathSync(join(processDirectory, 'exe'));
  const command = readFileSync(join(processDirectory, 'cmdline')).toString('utf8').split('\0');
  const environment = readFileSync(join(processDirectory, 'environ')).toString('utf8');
  return (
    actualExecutable === expectedNode &&
    command[1] === record.executablePath &&
    environment.includes(`AFTERLIFE_FIXTURE_OWNER_TOKEN=${record.ownerToken}`)
  );
}

async function terminateVerifiedOrphan(
  record: ExperimentOwnedProcessRecord
): Promise<'terminated' | 'already_exited' | 'unverified'> {
  if (!processIsAlive(record.pid)) {
    return 'already_exited';
  }
  if (process.platform !== 'linux' || !verifyLinuxProcessOwner(record)) {
    return 'unverified';
  }
  process.kill(record.pid, 'SIGKILL');
  const deadline = Date.now() + 3000;
  while (processIsAlive(record.pid) && Date.now() < deadline) {
    await delay(25);
  }
  if (processIsAlive(record.pid)) {
    throw new Error(`Owned fixture process ${record.pid} did not exit after SIGKILL.`);
  }
  return 'terminated';
}

export async function reconcileOrphanedFixtureProcesses(
  store: AfterlifeStore,
  runId: string
): Promise<{ readonly terminated: number; readonly interruptedAttempts: readonly string[] }> {
  const processes = store.listActiveExperimentOwnedProcesses(runId);
  const outcomes = new Map<string, 'terminated' | 'already_exited' | 'unverified'>();
  for (const ownedProcess of processes) {
    const outcome = await terminateVerifiedOrphan(ownedProcess);
    outcomes.set(`${ownedProcess.attemptId}:${ownedProcess.pid}`, outcome);
    if (outcome !== 'unverified') {
      store.markExperimentOwnedProcessStopped(ownedProcess.attemptId, ownedProcess.pid);
      event(store, ownedProcess.attemptId, 'orphan_process_reconciled', {
        pid: ownedProcess.pid,
        outcome,
      });
    }
  }

  const claimedAttempts = store.listClaimedExperimentCaseAttempts(runId);
  const interruptedAttempts: string[] = [];
  for (const attempt of claimedAttempts) {
    const attemptProcesses = processes.filter((owned) => owned.attemptId === attempt.attemptId);
    if (
      attemptProcesses.some(
        (owned) => outcomes.get(`${owned.attemptId}:${owned.pid}`) === 'unverified'
      )
    ) {
      throw new Error('An unverified process remains attached to an unfinished fixture attempt.');
    }
    event(store, attempt.attemptId, 'experiment_attempt_recovered_as_interrupted', {
      reason: 'orchestration_worker_terminated',
      registeredProcessCount: attemptProcesses.length,
    });
    store.interruptExperimentCaseAttempt({
      attemptId: attempt.attemptId,
      ownerId: attempt.ownerId,
      resultJson: {
        reason: 'orchestration_worker_terminated',
        registeredProcessCount: attemptProcesses.length,
      },
    });
    interruptedAttempts.push(attempt.attemptId);
  }
  return {
    terminated: [...outcomes.values()].filter((outcome) => outcome === 'terminated').length,
    interruptedAttempts,
  };
}

export async function shouldHoldBoundaryForRecoveryTest(
  experimentId: string,
  boundaryId: CheckoutBoundaryId
): Promise<boolean> {
  if (process.env.NODE_ENV !== 'test') {
    return false;
  }
  if (process.env.AFTERLIFE_TEST_BLOCK_EXPERIMENT_ID !== experimentId) {
    return false;
  }
  if (process.env.AFTERLIFE_TEST_BLOCK_BOUNDARY_ID !== boundaryId) {
    return false;
  }
  const reachedFile = process.env.AFTERLIFE_TEST_EXPERIMENT_REACHED_FILE;
  const releaseFile = process.env.AFTERLIFE_TEST_EXPERIMENT_RELEASE_FILE;
  if (reachedFile === undefined || releaseFile === undefined) {
    return false;
  }
  writeFileSync(
    reachedFile,
    JSON.stringify({ experimentId, boundaryId, reachedAt: new Date().toISOString() })
  );
  const startedAt = Date.now();
  while (!existsSync(releaseFile) && Date.now() - startedAt < 60_000) {
    await delay(25);
  }
  return !existsSync(releaseFile);
}

export function resolvedFixtureProcessPath(): string {
  return resolve(checkoutFixtureProcessEntry());
}

export function snapshotHasBoundary(
  snapshot: CheckoutSnapshot,
  boundary: CheckoutBoundaryId
): boolean {
  return snapshot.operationSequence.some((eventRecord) => eventRecord.boundaryId === boundary);
}
