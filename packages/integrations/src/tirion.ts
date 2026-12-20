import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { trustedChildPath } from '@afterlife/domain';

const MAX_PROMPT_LENGTH = 32_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576;
const DEFAULT_TIMEOUT_MS = 120_000;

export type TirionExitClassification =
  'success' | 'permission_denied' | 'incomplete' | 'provider_error' | 'failure';

export interface TirionProcessResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly outputExceeded: boolean;
}

export interface TirionProcessRunnerOptions {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly signal?: AbortSignal;
}

export type TirionProcessRunner = (
  options: TirionProcessRunnerOptions
) => Promise<TirionProcessResult>;

export interface TirionInvocationOptions {
  readonly workspace: string;
  readonly prompt: string;
  readonly mode?: 'inspect' | 'repair';
  readonly maxModelRequests?: number;
  readonly allowedTools?: readonly string[];
  readonly deniedTools?: readonly string[];
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly signal?: AbortSignal;
}

export interface TirionInvocationResult {
  readonly classification: TirionExitClassification;
  readonly exitCode: number | null;
  readonly sessionId?: string;
  readonly modelRequests: number;
  readonly error?: string;
}

export function parseTirionMaxModelRequests(raw: string | undefined): number {
  if (raw === undefined) return 8;
  if (!/^\d+$/.test(raw)) {
    throw new Error('AFTERLIFE_TIRION_MAX_MODEL_REQUESTS must be an integer from 1 to 32.');
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 32) {
    throw new Error('AFTERLIFE_TIRION_MAX_MODEL_REQUESTS must be an integer from 1 to 32.');
  }
  return value;
}

export interface TirionVortexStatus {
  readonly status: 'ready' | 'not_configured' | 'unavailable' | 'unknown';
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveExecutable(
  command: string,
  searchPath = process.env.PATH ?? ''
): string | undefined {
  if (isAbsolute(command)) {
    return isExecutable(command) ? resolve(command) : undefined;
  }

  if (command.includes(sep) || (sep === '\\' && command.includes('/'))) {
    const candidate = resolve(command);
    return isExecutable(candidate) ? candidate : undefined;
  }

  for (const directory of searchPath.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    const candidate = resolve(directory, command);
    if (isExecutable(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function appendBounded(chunks: Buffer[], currentBytes: number, chunk: Buffer, maxBytes: number) {
  const remaining = maxBytes - currentBytes;
  if (remaining <= 0) {
    return { bytes: currentBytes, exceeded: true };
  }

  const selected = chunk.subarray(0, remaining);
  chunks.push(selected);
  return { bytes: currentBytes + selected.length, exceeded: selected.length < chunk.length };
}

function terminateProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    return;
  }

  try {
    if (process.platform !== 'win32') {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    child.kill(signal);
  }
}

export const runTirionProcess: TirionProcessRunner = (options) =>
  new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(options.executable, [...options.args], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let timedOut = false;
    let aborted = false;
    let outputExceeded = false;
    let killTimer: NodeJS.Timeout | undefined;
    let timeoutTimer: NodeJS.Timeout | undefined;

    const kill = () => {
      terminateProcessGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => terminateProcessGroup(child, 'SIGKILL'), 1000);
      killTimer.unref();
    };
    const onAbort = () => {
      aborted = true;
      kill();
    };
    const appendOutput = (target: Buffer[], chunk: Buffer) => {
      const result = appendBounded(target, outputBytes, chunk, options.maxOutputBytes);
      outputBytes = result.bytes;
      if (result.exceeded && !outputExceeded) {
        outputExceeded = true;
        kill();
      }
    };

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    timeoutTimer.unref();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) {
      onAbort();
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      appendOutput(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      appendOutput(stderr, chunk);
    });
    child.once('error', (error) => {
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', onAbort);
      rejectPromise(error);
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', onAbort);
      resolvePromise({
        exitCode,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        timedOut,
        aborted,
        outputExceeded,
      });
    });
  });

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizedString(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replaceAll('-', '_') : '';
}

function isPermissionOutcome(value: string): boolean {
  return (
    value.includes('permission_denied') ||
    value.includes('permission_refused') ||
    value.includes('approval_denied') ||
    value.includes('tool_denied')
  );
}

function isProviderOutcome(value: string): boolean {
  return (
    value.includes('provider_error') ||
    value.includes('provider_unavailable') ||
    value.includes('resource_exhausted') ||
    value.includes('rate_limit') ||
    value.includes('quota')
  );
}

export function classifyTirionExit(
  exitCode: number | null,
  result: unknown,
  processError = ''
): TirionExitClassification {
  const root = objectValue(result);
  const outcome = objectValue(root?.outcome);
  const error = objectValue(root?.error);
  const classification = normalizedString(root?.exit_classification);
  const status = normalizedString(outcome?.status);
  const errorKind = normalizedString(error?.kind ?? error?.code ?? error?.type);
  const failureText = `${normalizedString(error?.message)} ${processError.toLowerCase()}`;

  if (
    isPermissionOutcome(classification) ||
    isPermissionOutcome(status) ||
    isPermissionOutcome(errorKind)
  ) {
    return 'permission_denied';
  }
  if (
    isProviderOutcome(classification) ||
    isProviderOutcome(status) ||
    isProviderOutcome(errorKind) ||
    failureText.includes('resource_exhausted')
  ) {
    return 'provider_error';
  }
  if (
    status === 'incomplete' ||
    status === 'interrupted' ||
    status === 'timed_out' ||
    status === 'waiting' ||
    status === 'needs_human' ||
    root?.stop_reason === 'timeout' ||
    root?.stop_reason === 'interrupted'
  ) {
    return 'incomplete';
  }
  if (failureText.includes('provider')) {
    return 'provider_error';
  }
  if (status === 'failed' || classification === 'failure') {
    return 'failure';
  }
  if (exitCode === 75) {
    return 'provider_error';
  }
  return exitCode === 0 ? 'success' : 'failure';
}

function missingProviderText(value: unknown, path: string): boolean {
  if (typeof value === 'string') {
    const text = value.toLowerCase();
    return (
      (path.includes('provider') &&
        ['missing', 'unavailable', 'not_configured', 'not configured', 'not found', 'none'].some(
          (part) => text.includes(part)
        )) ||
      (text.includes('provider') &&
        ['no provider', 'not configured', 'not found', 'unavailable'].some((part) =>
          text.includes(part)
        ))
    );
  }
  if (Array.isArray(value)) {
    return value.some((part) => missingProviderText(part, path));
  }
  const record = objectValue(value);
  return (
    record !== undefined &&
    Object.entries(record).some(([key, part]) =>
      missingProviderText(part, `${path}.${key.toLowerCase()}`)
    )
  );
}

export function doctorReportsMissingProvider(result: unknown): boolean {
  const root = objectValue(result);
  return missingProviderText(root?.checks ?? result, '');
}

function redact(text: string, env: NodeJS.ProcessEnv): string {
  const secrets = Object.entries(env)
    .filter(([key, value]) => /(?:API_KEY|TOKEN|SECRET|PASSWORD)/i.test(key) && Boolean(value))
    .map(([, value]) => value as string)
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  let sanitized = text;
  for (const secret of secrets) {
    sanitized = sanitized.replaceAll(secret, '[redacted]');
  }
  return sanitized;
}

function childEnvironment(source: NodeJS.ProcessEnv, executable: string): NodeJS.ProcessEnv {
  const allowedKeys = [
    'HOME',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'TIRION_HOME',
    'TIRION_CONFIG_DIR',
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const key of allowedKeys) {
    const value = source[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.PATH = trustedChildPath([executable]);
  env.NO_COLOR = '1';
  return env;
}

function isWithinRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

export class TirionAdapter {
  readonly executable: string | undefined;
  private readonly roots: readonly string[];
  private readonly env: NodeJS.ProcessEnv;
  private readonly runner: TirionProcessRunner;

  constructor(options: {
    readonly executable?: string;
    readonly workspaceRoots: readonly string[];
    readonly env?: NodeJS.ProcessEnv;
    readonly runner?: TirionProcessRunner;
  }) {
    this.env = options.env ?? process.env;
    this.executable = resolveExecutable(options.executable ?? 'tirion', this.env.PATH ?? '');
    this.roots = options.workspaceRoots.map((root) => realpathSync(root));
    this.runner = options.runner ?? runTirionProcess;
  }

  private approvedWorkspace(workspace: string): string {
    const canonical = realpathSync(workspace);
    if (!this.roots.some((root) => isWithinRoot(root, canonical))) {
      throw new Error('Workspace is outside the approved Tirion roots.');
    }
    return canonical;
  }

  private async execute(
    workspace: string,
    args: readonly string[],
    options: {
      readonly timeoutMs: number;
      readonly maxOutputBytes: number;
      readonly signal?: AbortSignal;
    }
  ): Promise<TirionProcessResult> {
    if (this.executable === undefined) {
      throw new Error('Tirion executable is not available.');
    }
    return this.runner({
      executable: this.executable,
      args,
      cwd: this.approvedWorkspace(workspace),
      env: childEnvironment(this.env, this.executable),
      timeoutMs: options.timeoutMs,
      maxOutputBytes: options.maxOutputBytes,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  }

  async run(options: TirionInvocationOptions): Promise<TirionInvocationResult> {
    const prompt = options.prompt.trim();
    if (prompt.length === 0 || prompt.length > MAX_PROMPT_LENGTH) {
      throw new Error(`Tirion prompt must contain 1 to ${MAX_PROMPT_LENGTH} characters.`);
    }
    const mode = options.mode ?? 'repair';
    const maxModelRequests = options.maxModelRequests ?? (mode === 'inspect' ? 4 : 8);
    if (!Number.isInteger(maxModelRequests) || maxModelRequests < 1 || maxModelRequests > 32) {
      throw new Error('Tirion model request limit must be between 1 and 32.');
    }
    if (mode === 'inspect' && maxModelRequests !== 4) {
      throw new Error('Tirion inspection is limited to four model requests.');
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
      throw new Error('Tirion timeout must be a positive safe integer.');
    }
    if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
      throw new Error('Tirion output limit must be a positive safe integer.');
    }
    const tools = [...(options.allowedTools ?? []), ...(options.deniedTools ?? [])];
    if (tools.some((tool) => !/^[a-z][a-z0-9_-]{0,63}$/.test(tool))) {
      throw new Error('Tirion tool names must be safe identifiers.');
    }

    const workspace = this.approvedWorkspace(options.workspace);
    const resultDirectory = mkdtempSync(join(tmpdir(), 'afterlife-tirion-'));
    const resultFile = join(resultDirectory, 'result.json');
    const args = [
      '-C',
      workspace,
      '--mode',
      mode === 'inspect' ? 'ask' : 'build',
      '--ephemeral',
      '--no-subagents',
      '--prompt-permission-mode',
      'allow-and-record',
      '--max-model-requests',
      String(maxModelRequests),
      '--timeout',
      String(Math.max(1, Math.ceil(timeoutMs / 1000))),
      '--format',
      'result-json',
      '--result-file',
      resultFile,
      '--prompt',
      prompt,
    ];
    for (const tool of options.allowedTools ?? []) {
      args.push('--allow-tool', tool);
    }
    const deniedTools =
      mode === 'inspect'
        ? ['write_file', 'edit_file', 'shell']
        : ['shell', ...(options.deniedTools ?? [])];
    for (const tool of deniedTools) {
      args.push('--deny-tool', tool);
    }

    try {
      const processResult = await this.execute(workspace, args, {
        timeoutMs,
        maxOutputBytes,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      let resultJson: unknown;
      try {
        resultJson = JSON.parse(readFileSync(resultFile, 'utf8')) as unknown;
      } catch {
        try {
          resultJson = JSON.parse(processResult.stdout) as unknown;
        } catch {
          resultJson = undefined;
        }
      }

      const classification =
        processResult.timedOut || processResult.aborted || processResult.outputExceeded
          ? 'incomplete'
          : resultJson === undefined
            ? 'failure'
            : classifyTirionExit(processResult.exitCode, resultJson, processResult.stderr);
      const root = objectValue(resultJson);
      const modelSteps = root?.model_steps;
      const modelRequests = Array.isArray(modelSteps)
        ? modelSteps.length
        : Number.isInteger(modelSteps) && typeof modelSteps === 'number' && modelSteps >= 0
          ? modelSteps
          : 0;
      const sessionId = typeof root?.session_id === 'string' ? root.session_id : undefined;
      const error =
        classification === 'success'
          ? undefined
          : redact(processResult.stderr || 'Tirion did not complete successfully.', this.env).slice(
              0,
              500
            );
      return {
        classification,
        exitCode: processResult.exitCode,
        modelRequests,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(error === undefined ? {} : { error }),
      };
    } finally {
      rmSync(resultDirectory, { recursive: true, force: true });
    }
  }

  async doctor(workspace: string): Promise<{
    readonly available: boolean;
    readonly missingProvider: boolean;
    readonly exitCode: number | null;
  }> {
    const processResult = await this.execute(workspace, ['-C', workspace, 'doctor', '--json'], {
      timeoutMs: 15_000,
      maxOutputBytes: 256_000,
    });
    let result: unknown;
    try {
      result = JSON.parse(processResult.stdout) as unknown;
    } catch {
      result = undefined;
    }
    return {
      available: processResult.exitCode === 0,
      missingProvider: doctorReportsMissingProvider(result),
      exitCode: processResult.exitCode,
    };
  }

  async vortexStatus(workspace: string): Promise<TirionVortexStatus> {
    const processResult = await this.execute(
      workspace,
      ['-C', workspace, 'vortex', 'status', '--json'],
      { timeoutMs: 15_000, maxOutputBytes: 64_000 }
    );
    let result: unknown;
    try {
      result = JSON.parse(processResult.stdout) as unknown;
    } catch {
      return { status: processResult.exitCode === 0 ? 'unknown' : 'unavailable' };
    }
    const root = objectValue(result);
    const status = normalizedString(root?.status ?? root?.state);
    if (
      root?.configured === true ||
      root?.ready === true ||
      status === 'ready' ||
      status === 'connected'
    ) {
      return { status: 'ready' };
    }
    if (
      status.includes('not_configured') ||
      status.includes('missing') ||
      root?.configured === false
    ) {
      return { status: 'not_configured' };
    }
    return { status: processResult.exitCode === 0 ? 'unknown' : 'unavailable' };
  }
}
