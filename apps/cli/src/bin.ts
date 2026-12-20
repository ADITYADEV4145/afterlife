import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runConfiguredDispatch } from '@afterlife/api/dispatch';
import {
  executionModeSchema,
  compareCodeUnits,
  trustedChildPath,
  type Project,
  type Run,
} from '@afterlife/domain';
import { DEFAULT_AFTERLIFE_MODEL, createExecutionProvider } from '@afterlife/agents';
import { AfterlifeStore, RunArtifactStore, exportRunEventsJsonl } from '@afterlife/storage';
import { resolveExecutable, TirionAdapter, VortexAdapter } from '@afterlife/integrations';
import { runAfterlifeWorker } from '@afterlife/worker';
import {
  buildCampaignExport,
  buildCampaignReport,
  campaignConfigSchema,
  expectedRunModeForRole,
  resumeSupervisedCampaign,
  startSupervisedCampaign,
  verifyCampaign,
} from '@afterlife/supervisor';
import { ProviderRegistry } from '@future-agi/omega-core';
import {
  buildRepairHistory,
  buildRepairEvidencePackage,
  buildCandidateWorkspace,
  createNotRunLokiMatrix,
  lokiDetectionMatrixSchema,
  LOKI_CANDIDATE_IDS,
  readLokiManifest,
  renderLokiDetectionMatrix,
} from '@afterlife/repair';
import {
  deliverRunReport,
  listNotifyChannelStatuses,
  loadNotifyConfig,
  type DeliveryResult,
} from '@afterlife/notify';
import {
  CHECKOUT_CONTRACT,
  DEFAULT_EXPERIMENT_BUDGET,
  buildCheckoutCampaignReport,
  checkoutBoundaryIdSchema,
  checkoutCampaignPlanFromJson,
  checkoutFixtureRevision,
  checkoutVariantSchema,
  createCheckoutExperimentPlan,
  experimentBudgetSchema,
  readUniverseComparison,
  replayExperimentWithExecution,
  replayRecordedExperiment,
  renderUniverseComparisonTable,
  runUniverseComparison,
  type ExperimentBudget,
  type RunCheckoutCampaignOptions,
} from '@afterlife/experiments';

const COMMANDS = [
  'doctor',
  'init',
  'run',
  'status',
  'runs',
  'resume',
  'events',
  'inspect',
  'export',
  'cancel',
  'plan',
  'experiment',
  'matrix',
  'failures',
  'replay',
  'evidence',
  'repair',
  'loki',
  'universes',
  'notify',
  'campaign',
  'dispatch run-due',
] as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function optionValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function requestedRunId(args: readonly string[]): string | undefined {
  const index = args.indexOf('--run-id');
  if (index === -1) return undefined;
  const runId = args[index + 1];
  if (runId === undefined || runId.startsWith('--') || !UUID_PATTERN.test(runId)) {
    throw new Error('--run-id must be a valid UUID.');
  }
  return runId;
}

function hasFlag(args: readonly string[], name: string): boolean {
  return args.includes(name);
}

function workspaceRoot(args: readonly string[]): string {
  return realpathSync(resolve(optionValue(args, '--workspace') ?? process.cwd()));
}

function databasePath(root: string): string {
  return resolve(process.env.AFTERLIFE_DB_PATH ?? join(root, '.afterlife', 'afterlife.sqlite'));
}

function configuredModel(): string {
  return (
    process.env.AFTERLIFE_MODEL ?? process.env.AFTERLIFE_OMEGA_MODEL ?? DEFAULT_AFTERLIFE_MODEL
  );
}

function configuredWorkerLeaseDuration(): number {
  const leaseDurationMs = Number(process.env.AFTERLIFE_WORKER_LEASE_MS ?? 30_000);
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 1) {
    throw new Error('AFTERLIFE_WORKER_LEASE_MS must be a positive integer.');
  }
  return leaseDurationMs;
}

function artifactsPath(dbPath: string): string {
  return resolve(process.env.AFTERLIFE_ARTIFACTS_DIR ?? join(dirname(dbPath), 'artifacts'));
}

function runIdArg(args: readonly string[]): string {
  const runId = args[0];
  if (runId === undefined || runId.startsWith('--')) {
    throw new Error('A run ID is required.');
  }
  return runId;
}

function currentRevision(root: string): string {
  const git = resolveExecutable('git');
  if (git === undefined) {
    return 'unavailable';
  }
  const env = gitEnvironment(git);
  try {
    const revision = execFileSync(git, ['-C', root, 'rev-parse', 'HEAD'], {
      cwd: root,
      env,
      encoding: 'utf8',
      maxBuffer: 4096,
      shell: false,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return revision.length > 0 ? revision : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

interface AcceptedRepairCandidate {
  readonly workspacePath?: string;
  readonly candidateId: string;
  readonly runId: string;
  readonly sourceRevision: string | null;
  readonly patchArtifact: {
    readonly artifactId: string;
    readonly digestSha256: string;
  } | null;
}

interface UniverseCandidateResolution {
  readonly candidateWorkspace?: {
    readonly workspaceRoot: string;
    readonly sourceRevision: string;
    readonly repairId: { readonly runId: string; readonly candidateId: string };
  };
  readonly unavailableReason?: 'candidate_diff_missing' | 'candidate_build_failed';
  readonly cleanup: () => void;
}

function acceptedRepairCandidates(workflow: {
  readonly runId: string;
  readonly payload: Record<string, unknown>;
}): AcceptedRepairCandidate[] {
  const finalResult = objectValue(workflow.payload.finalResult);
  const candidates = Array.isArray(finalResult?.candidates) ? finalResult.candidates : [];
  const task = objectValue(workflow.payload.task);
  const sourceRevision = typeof task?.sourceRevision === 'string' ? task.sourceRevision : null;
  return candidates.flatMap((value) => {
    const row = objectValue(value);
    const verdict = objectValue(row?.verdict);
    const metadata = objectValue(row?.candidate);
    const candidateId = row?.candidateId ?? metadata?.candidateId;
    const workspacePath = row?.workspacePath ?? metadata?.workspacePath;
    const patchArtifact = objectValue(row?.patchArtifact);
    const artifactId = patchArtifact?.artifactId;
    const digestSha256 = patchArtifact?.digestSha256;
    return verdict?.verdict === 'verified_ready_for_review' && typeof candidateId === 'string'
      ? [
          {
            candidateId,
            runId: workflow.runId,
            sourceRevision,
            ...(typeof workspacePath === 'string' ? { workspacePath } : {}),
            patchArtifact:
              typeof artifactId === 'string' && typeof digestSha256 === 'string'
                ? { artifactId, digestSha256 }
                : null,
          },
        ]
      : [];
  });
}

export async function resolveUniverseCandidate(
  store: AfterlifeStore,
  repairRunId: string | undefined,
  candidateWorkspacePath: string | undefined,
  repoRoot: string,
  artifactStore: RunArtifactStore
): Promise<UniverseCandidateResolution | undefined> {
  if (repairRunId !== undefined && candidateWorkspacePath !== undefined) {
    throw new Error('Use either --repair-run or --candidate-workspace, not both.');
  }
  if (repairRunId === undefined && candidateWorkspacePath === undefined) return undefined;
  const workflows =
    repairRunId === undefined
      ? store.listRuns().flatMap((run) => store.listRepairWorkflows(run.id))
      : store.listRepairWorkflows(repairRunId);
  if (repairRunId !== undefined && store.getRun(repairRunId) === null) {
    throw new Error('Repair run was not found.');
  }
  const accepted = workflows.flatMap(acceptedRepairCandidates);
  if (candidateWorkspacePath !== undefined) {
    const workspaceRoot = realpathSync(resolve(candidateWorkspacePath));
    const matches = accepted.filter(
      (candidate) =>
        candidate.workspacePath !== undefined &&
        realpathSync(resolve(candidate.workspacePath)) === workspaceRoot
    );
    if (matches.length !== 1) {
      throw new Error(
        '--candidate-workspace must identify one recorded, accepted repair candidate.'
      );
    }
    return {
      candidateWorkspace: {
        workspaceRoot,
        sourceRevision: currentRevision(workspaceRoot),
        repairId: { runId: matches[0]!.runId, candidateId: matches[0]!.candidateId },
      },
      cleanup: () => {},
    };
  }
  if (accepted.length > 1) {
    throw new Error('Multiple accepted candidates exist; select a repair run with --repair-run.');
  }
  const candidate = accepted[0];
  if (candidate === undefined) return undefined;
  const repairId = { runId: candidate.runId, candidateId: candidate.candidateId };
  const patchReference = candidate.patchArtifact;
  if (
    patchReference === null ||
    store.getArtifact(patchReference.artifactId)?.runId !== candidate.runId
  ) {
    return { unavailableReason: 'candidate_diff_missing', cleanup: () => {} };
  }

  const patchBytes = artifactStore.read(candidate.runId, patchReference.artifactId);
  if (
    createHash('sha256').update(patchBytes).digest('hex') !==
    patchReference.digestSha256.toLowerCase()
  ) {
    throw new Error('The accepted candidate diff artifact digest does not match its reference.');
  }
  const patchRecord = objectValue(JSON.parse(patchBytes.toString('utf8')) as unknown);
  const baselineCommit = patchRecord?.baselineCommit;
  const diffSha256 = patchRecord?.diffSha256;
  const storedPatch = patchRecord?.patch;
  if (
    patchRecord?.candidateId !== candidate.candidateId ||
    typeof baselineCommit !== 'string' ||
    !/^[a-f0-9]{40}$/i.test(baselineCommit) ||
    (candidate.sourceRevision !== null && candidate.sourceRevision !== baselineCommit) ||
    typeof diffSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(diffSha256) ||
    typeof storedPatch !== 'string' ||
    createHash('sha256').update(storedPatch).digest('hex') !== diffSha256.toLowerCase()
  ) {
    throw new Error('The accepted candidate diff artifact is invalid or has a mismatched source.');
  }
  const patch = storedPatch.endsWith('\n') ? storedPatch : `${storedPatch}\n`;

  const git = resolveExecutable('git');
  if (git === undefined) throw new Error('Git is required to materialize an accepted candidate.');
  const environment = gitEnvironment(git);
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'afterlife-universe-candidate-'));
  const workspaceRoot = join(temporaryRoot, 'workspace');
  const cleanup = () => {
    try {
      execFileSync(git, ['-C', repoRoot, 'worktree', 'remove', '--force', workspaceRoot], {
        cwd: repoRoot,
        env: environment,
        shell: false,
        timeout: 10_000,
        stdio: 'ignore',
      });
    } catch {
      // The worktree may not have been registered if checkout failed.
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  };
  try {
    execFileSync(
      git,
      ['-C', repoRoot, 'worktree', 'add', '--quiet', '--detach', workspaceRoot, baselineCommit],
      {
        cwd: repoRoot,
        env: environment,
        maxBuffer: 1024 * 1024,
        shell: false,
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    execFileSync(git, ['-C', workspaceRoot, 'apply', '--binary', '--whitespace=nowarn'], {
      cwd: workspaceRoot,
      env: environment,
      input: patch,
      maxBuffer: 1024 * 1024,
      shell: false,
      timeout: 30_000,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
  } catch (error) {
    cleanup();
    throw new Error('The accepted candidate diff could not be applied to its source revision.', {
      cause: error,
    });
  }
  try {
    const build = await buildCandidateWorkspace({
      candidateRoot: workspaceRoot,
      candidateDependencyRoot: repoRoot,
    });
    if (build.status !== 'passed') {
      cleanup();
      return { unavailableReason: 'candidate_build_failed', cleanup: () => {} };
    }
  } catch {
    cleanup();
    return { unavailableReason: 'candidate_build_failed', cleanup: () => {} };
  }
  return {
    candidateWorkspace: {
      workspaceRoot,
      sourceRevision: baselineCommit,
      repairId,
    },
    cleanup,
  };
}

function gitEnvironment(git: string): NodeJS.ProcessEnv {
  return {
    PATH: trustedChildPath([git]),
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
  };
}

function workspaceDigest(root: string, git: string): string {
  const env = gitEnvironment(git);
  const diff = execFileSync(git, ['-C', root, 'diff', '--binary', 'HEAD', '--'], {
    cwd: root,
    env,
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const untracked = execFileSync(
    git,
    ['-C', root, 'ls-files', '--others', '--exclude-standard', '-z'],
    {
      cwd: root,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      shell: false,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  )
    .split('\0')
    .filter((path) => path.length > 0)
    .sort(compareCodeUnits);
  const hasher = createHash('sha256').update(diff);
  for (const path of untracked) {
    const absolutePath = resolve(root, path);
    const relativePath = relative(root, absolutePath);
    if (relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
      throw new Error('Untracked workspace path escapes its root.');
    }
    hasher.update('\0').update(path).update('\0').update(readFileSync(absolutePath));
  }
  return hasher.digest('hex');
}

function createConfigurationHash(root: string, model: string): string {
  const git = resolveExecutable('git');
  const workingTree = git === undefined ? 'unavailable' : workspaceDigest(root, git);
  return createHash('sha256')
    .update(JSON.stringify({ project: basename(root), model, workingTree, schemaVersion: 1 }))
    .digest('hex');
}

function getOrCreateProject(store: AfterlifeStore, root: string, model: string): Project {
  const name = basename(root);
  const existing = store.listProjects().find((project) => project.name === name);
  if (existing !== undefined) {
    return existing;
  }

  const now = new Date().toISOString();
  const project: Project = {
    id: randomUUID(),
    schemaVersion: 1,
    createdAt: now,
    correlationId: randomUUID(),
    name,
    description: 'AFTERLIFE resilience-evaluation target',
    sourceRevision: currentRevision(root),
    configurationHash: createConfigurationHash(root, model),
    evidenceReferences: [],
  };
  return store.saveProject(project);
}

function createRun(
  store: AfterlifeStore,
  project: Project,
  mode: ReturnType<typeof executionModeSchema.parse>,
  root: string,
  options: {
    readonly id?: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly sourceRevision?: string;
    readonly configurationHash?: string;
  } = {}
): string {
  const id = options.id ?? randomUUID();
  const now = new Date().toISOString();
  const run: Run = {
    id,
    schemaVersion: 1,
    createdAt: now,
    correlationId: id,
    projectId: project.id,
    status: 'created',
    executionMode: mode,
    sequenceNumber: 0,
    sourceRevision: options.sourceRevision ?? project.sourceRevision,
    configurationHash: options.configurationHash ?? project.configurationHash,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workspaceRoot: root, ...options.metadata },
  };
  if (!UUID_PATTERN.test(id)) throw new Error('Run ID must be a valid UUID.');
  return store.transaction(() => {
    if (store.getRun(id) !== null) throw new Error(`Run ID already exists: ${id}`);
    store.saveRun(run);
    return id;
  });
}

function integerOption(args: readonly string[], name: string, fallback: number): number {
  const value = optionValue(args, name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${name} must be a safe integer.`);
  }
  return parsed;
}

function experimentBudgetFromArgs(args: readonly string[]): ExperimentBudget {
  return experimentBudgetSchema.parse({
    ...DEFAULT_EXPERIMENT_BUDGET,
    maxUniqueCases: integerOption(args, '--max-cases', DEFAULT_EXPERIMENT_BUDGET.maxUniqueCases),
    maxRepetitions: integerOption(args, '--repetitions', DEFAULT_EXPERIMENT_BUDGET.maxRepetitions),
    maxConcurrency: integerOption(args, '--concurrency', DEFAULT_EXPERIMENT_BUDGET.maxConcurrency),
    maxExperimentDurationMs: integerOption(
      args,
      '--experiment-timeout-ms',
      DEFAULT_EXPERIMENT_BUDGET.maxExperimentDurationMs
    ),
    maxTotalRunDurationMs: integerOption(
      args,
      '--run-timeout-ms',
      DEFAULT_EXPERIMENT_BUDGET.maxTotalRunDurationMs
    ),
    maxRetainedArtifacts: integerOption(
      args,
      '--max-artifacts',
      DEFAULT_EXPERIMENT_BUDGET.maxRetainedArtifacts
    ),
  });
}

function createCheckoutPlan(args: readonly string[], runId: string = randomUUID()) {
  return createCheckoutExperimentPlan({
    runId,
    variant: checkoutVariantSchema.parse(optionValue(args, '--variant') ?? 'reference'),
    fixtureRevision: checkoutFixtureRevision(),
    seed: integerOption(args, '--seed', 42),
    contract: CHECKOUT_CONTRACT,
    budget: experimentBudgetFromArgs(args),
  });
}

function checkoutCampaignOptions(
  store: AfterlifeStore,
  dbPath: string,
  runId: string
): {
  readonly options: RunCheckoutCampaignOptions;
  readonly artifactStore: RunArtifactStore;
} {
  const run = store.getRun(runId);
  const campaign = store.getExperimentCampaignForRun(runId);
  if (run === null || campaign === null) {
    throw new Error('Checkout experiment campaign was not found.');
  }
  const plan = checkoutCampaignPlanFromJson(campaign.planJson);
  const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
  return {
    artifactStore,
    options: {
      store,
      artifactStore,
      plan,
      sourceRevision: run.sourceRevision,
      configurationHash: run.configurationHash,
      runAttemptNumber: run.attemptNumber,
      ownerId: `report-${process.pid}`,
      workspaceRoot: resolve(dirname(dbPath), 'checkout-experiments'),
      preferredCaseIds: [],
    },
  };
}

function matrixText(matrix: ReturnType<typeof buildCheckoutCampaignReport>['matrix']): string {
  const cases = matrix.experiments;
  const invariants = matrix.invariants;
  const recovery = matrix.recovery;
  return [
    `Boundary coverage: ${(matrix.boundaries.coverage * 100).toFixed(1)}% (${matrix.boundaries.observed.length}/${matrix.boundaries.reachable.length})`,
    `Cases: ${cases.completedCases}/${cases.uniqueCases} completed; ${cases.passedCases} passed; ${cases.violatedCases} violated; ${cases.inconclusiveCases} inconclusive; ${cases.unreachableCases} unreachable; ${cases.unattemptedCases} unattempted.`,
    `Attempts: ${cases.attempts}; ${cases.repetitions} repetitions; ${cases.confirmedViolations} confirmed violating cases.`,
    `Invariants: ${invariants.passed} passed; ${invariants.violated} violated; ${invariants.inconclusive} inconclusive; ${invariants.notApplicable} not applicable.`,
    `Recovery: ${recovery.recoveredAttempts}/${recovery.attemptedInterruptionCases} interruption cases recovered; ${recovery.workerInterruptedAttempts} worker-interrupted attempts; ${recovery.recoveryViolations} recovery violations.`,
    `Declared boundaries: ${matrix.boundaries.declared.join(', ')}`,
    `Observed boundaries: ${matrix.boundaries.observed.join(', ') || 'none'}`,
  ].join('\n');
}

function failuresText(
  failures: ReturnType<typeof buildCheckoutCampaignReport>['failures']
): string {
  if (failures.length === 0) return 'No failure groups recorded.';
  return failures
    .map(
      (failure) =>
        `${failure.kind} ${failure.invariantId ?? 'infrastructure'} ${failure.classification} ` +
        `attempts=${failure.attemptCount} violations=${failure.violationCount} ` +
        `reproduction=${(failure.reproductionRate * 100).toFixed(1)}% fingerprint=${failure.fingerprint}`
    )
    .join('\n');
}

function readReplayResponses(path: string | undefined): readonly string[] | undefined {
  if (path === undefined || path.length === 0) {
    return undefined;
  }
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(value) || !value.every((response) => typeof response === 'string')) {
    throw new Error('Replay file must contain an array of recorded response strings.');
  }
  return value;
}

function writeOutput(value: unknown, json: boolean, outputPath?: string): void {
  const output =
    typeof value === 'string' && !json ? value : (JSON.stringify(value, null, 2) ?? 'null');
  if (outputPath !== undefined) {
    const target = resolve(outputPath);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    const temporaryPath = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporaryPath, `${output}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(temporaryPath, target);
    return;
  }
  console.log(output);
}

async function doctor(root: string, json: boolean): Promise<void> {
  const tirion = new TirionAdapter({
    executable: process.env.TIRION_PATH || 'tirion',
    workspaceRoots: [root],
  });
  const tirionDetected = tirion.executable !== undefined;
  let tirionDoctor: Awaited<ReturnType<TirionAdapter['doctor']>> | undefined;
  let vortexStatus: Awaited<ReturnType<TirionAdapter['vortexStatus']>> = { status: 'unknown' };
  if (tirionDetected) {
    try {
      tirionDoctor = await tirion.doctor(root);
    } catch {
      tirionDoctor = { available: false, missingProvider: false, exitCode: null };
    }
    try {
      vortexStatus = await new VortexAdapter(tirion).detect(root);
    } catch {
      vortexStatus = { status: 'unavailable' };
    }
  }

  const model = configuredModel();
  let omega: {
    readonly available: boolean;
    readonly providerId?: string;
    readonly registered: boolean;
    readonly credentialConfigured: boolean;
  };
  try {
    const provider = createExecutionProvider('live', model);
    const providers = new ProviderRegistry().register(provider);
    omega = {
      available: true,
      providerId: provider.id,
      registered: providers.has(provider.id),
      credentialConfigured: Boolean(process.env.GOOGLE_API_KEY),
    };
  } catch {
    omega = {
      available: false,
      registered: false,
      credentialConfigured: Boolean(process.env.GOOGLE_API_KEY),
    };
  }
  const missingSonarRequirements = [
    ...(process.env.SONAR_TOKEN ? [] : ['SONAR_TOKEN']),
    ...(process.env.SONAR_PROJECT_KEY ? [] : ['SONAR_PROJECT_KEY']),
  ];

  const store = new AfterlifeStore(':memory:');
  const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
  const result = {
    node: {
      version: process.versions.node,
      supported:
        nodeMajor !== undefined &&
        nodeMinor !== undefined &&
        (nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 18)),
    },
    tirion: {
      detected: tirionDetected,
      ...(tirion.executable === undefined ? {} : { executable: tirion.executable }),
      doctorAvailable: tirionDoctor?.available ?? false,
      missingProvider: tirionDoctor?.missingProvider ?? false,
    },
    omega: {
      ...omega,
      defaultModel: model,
    },
    sonarqube: {
      configured: missingSonarRequirements.length === 0,
      missingRequirements: missingSonarRequirements,
    },
    vortex: vortexStatus,
    storage: store.getDiagnostics(),
  };
  store.close();
  writeOutput(result, json);
  if (!result.node.supported || !result.tirion.detected || !result.omega.registered) {
    process.exitCode = 1;
  }
}

async function runOrResume(
  store: AfterlifeStore,
  root: string,
  dbPath: string,
  args: readonly string[],
  resumeRunId?: string
): Promise<void> {
  const requestedId = resumeRunId === undefined ? requestedRunId(args) : undefined;
  const runId =
    resumeRunId ??
    createRun(
      store,
      getOrCreateProject(store, root, optionValue(args, '--model') ?? configuredModel()),
      executionModeSchema.parse(optionValue(args, '--mode') ?? 'live'),
      root,
      requestedId === undefined ? {} : { id: requestedId }
    );
  const replayResponses = readReplayResponses(optionValue(args, '--replay-file'));
  const result = await runAfterlifeWorker({
    store,
    runId,
    artifactsRoot: artifactsPath(dbPath),
    resume: resumeRunId !== undefined,
    model: optionValue(args, '--model') ?? configuredModel(),
    leaseDurationMs: configuredWorkerLeaseDuration(),
    ...(replayResponses === undefined ? {} : { replayResponses }),
  });
  const notifications = hasFlag(args, '--notify')
    ? await sendRunNotifications(store, root, runId)
    : undefined;
  writeOutput(
    notifications === undefined ? result : { ...result, notifications: notifications.results },
    hasFlag(args, '--json')
  );
  if (result.status === 'failed') {
    process.exitCode = 1;
  }
  if (
    notifications !== undefined &&
    (notifications.enabledChannelCount === 0 ||
      notifications.results.some((entry) =>
        ['failed', 'ambiguous', 'unconfigured', 'unavailable'].includes(entry.status)
      ))
  ) {
    process.exitCode = 1;
  }
}

async function sendRunNotifications(
  store: AfterlifeStore,
  root: string,
  runId: string
): Promise<{ readonly enabledChannelCount: number; readonly results: DeliveryResult[] }> {
  const config = loadNotifyConfig(root);
  return {
    enabledChannelCount: config.channels.filter((channel) => channel.enabled).length,
    results: await deliverRunReport({
      store,
      runId,
      channels: config.channels,
    }),
  };
}

async function handleNotifyCommand(
  store: AfterlifeStore,
  root: string,
  args: readonly string[],
  json: boolean
): Promise<void> {
  const config = loadNotifyConfig(root);
  const runId = runIdArg(args);
  const dryRun = hasFlag(args, '--dry-run');
  const run = store.getRun(runId);
  if (run === null) throw new Error('Run was not found.');
  const results = await deliverRunReport({
    store,
    runId,
    channels: config.channels,
    dryRun,
  });
  const output = {
    runId,
    executionMode: run.executionMode,
    dryRun,
    configuredChannelCount: config.channels.filter((channel) => channel.enabled).length,
    deliveries: results.map((result) => ({
      channelId: result.channelId,
      type: result.type,
      recipients: result.recipients,
      readiness: result.readiness,
      status: result.status,
      ...(result.errorCode === undefined ? {} : { errorCode: result.errorCode }),
      ...(result.renderedMessage === undefined ? {} : { message: result.renderedMessage }),
    })),
  };
  writeOutput(output, json, optionValue(args, '--output'));
  if (
    !dryRun &&
    (output.configuredChannelCount === 0 ||
      results.some((entry) =>
        ['failed', 'ambiguous', 'unconfigured', 'unavailable'].includes(entry.status)
      ))
  ) {
    process.exitCode = 1;
  }
}

function findRepairWorkflow(store: AfterlifeStore, identifier: string) {
  const byTask = store.getRepairWorkflow(identifier);
  if (byTask !== null) return byTask;
  return store.listRepairWorkflows(identifier)[0] ?? null;
}

async function handleRepairCommand(
  store: AfterlifeStore,
  root: string,
  dbPath: string,
  args: readonly string[],
  json: boolean
): Promise<void> {
  const action = args[0];
  if (action === 'history') {
    const identifier = args[1];
    if (identifier === undefined) {
      throw new Error('Usage: afterlife repair history <run-or-task-id> [--json].');
    }
    const history = buildRepairHistory(store, identifier);
    if (history === null) throw new Error('Repair history was not found.');
    const outputPath = optionValue(args, '--output');
    if (json) {
      writeOutput(history, true, outputPath);
    } else {
      const output = history.workflows.flatMap((workflow) =>
        workflow.candidates.map((candidate) => {
          const latestState = candidate.lifecycleTransitions.at(-1)?.to ?? 'PROPOSED';
          const transitions = candidate.lifecycleTransitions
            .map(
              (transition) =>
                `${transition.from ?? '∅'} → ${transition.to} (${transition.occurredAt})`
            )
            .join('\n  ');
          const checks = candidate.checks
            .map((check) => `${check.name}: ${check.status}`)
            .join(', ');
          const tirion = candidate.tirionOperations
            .map(
              (operation) =>
                `${operation.operationName}: ${operation.status} (${operation.classification ?? 'unclassified'}, ${operation.durationMs ?? 'unknown'} ms)`
            )
            .join(', ');
          return [
            `${candidate.candidateId} · ${candidate.origin} · ${latestState}`,
            `  Lifecycle: ${transitions || 'No transitions recorded'}`,
            `  Checks: ${checks || 'none'}`,
            `  Blocking reasons: ${candidate.blockingReasons.join(', ') || 'none'}`,
            `  PHOENIX citation review: source references ${
              candidate.phoenixCitationReview?.droppedSourceReferences
                .map(({ index, code }) => `${index}:${code}`)
                .join(', ') || 'none'
            }; facts ${
              candidate.phoenixCitationReview?.droppedFacts
                .map(({ index, code }) => `${index}:${code}`)
                .join(', ') || 'none'
            }`,
            `  Tirion: ${tirion || 'none'}`,
            `  Evidence returned: ${
              candidate.evidenceReturnedToTirion === 'none'
                ? 'none'
                : candidate.evidenceReturnedToTirion
                    .map(
                      (section) =>
                        `${section.operationName}/${section.name} sha256:${section.digestSha256}`
                    )
                    .join(', ')
            }`,
          ].join('\n');
        })
      );
      writeOutput(
        output.join('\n\n') || 'No repair candidate attempts recorded.',
        false,
        outputPath
      );
    }
    return;
  }
  if (action === 'start') {
    const sourceRunId = args[1];
    const modeValue = optionValue(args, '--mode');
    if (sourceRunId === undefined || modeValue === undefined) {
      throw new Error(
        'Usage: afterlife repair start <source-run-id> --mode <live|fixture_test|recorded_replay> [--run-id <uuid>].'
      );
    }
    const sourceRun = store.getRun(sourceRunId);
    const campaign = store.getExperimentCampaignForRun(sourceRunId);
    if (
      sourceRun === null ||
      sourceRun.status !== 'completed' ||
      campaign === null ||
      campaign.status !== 'completed'
    ) {
      throw new Error('Repair requires a completed Phase 02 campaign.');
    }
    const mode = executionModeSchema.parse(modeValue);
    const requestedId = requestedRunId(args);
    const model = optionValue(args, '--model') ?? configuredModel();
    const project = getOrCreateProject(store, root, model);
    const runId = createRun(store, project, mode, root, {
      ...(requestedId === undefined ? {} : { id: requestedId }),
      sourceRevision: sourceRun.sourceRevision,
      configurationHash: createConfigurationHash(root, model),
      metadata: {
        workflowType: 'repair',
        sourceExperimentRunId: sourceRunId,
      },
    });
    const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
    const evidence = buildRepairEvidencePackage({
      store,
      artifactStore,
      repairRunId: runId,
      sourceExperimentRunId: sourceRunId,
      sourceRoot: root,
    });
    const requestedCandidates = optionValue(args, '--candidates');
    const candidateKinds: ('good' | 'bad')[] =
      requestedCandidates === undefined
        ? ['good', 'bad']
        : requestedCandidates.split(',').map((kind) => {
            if (kind !== 'good' && kind !== 'bad') {
              throw new Error('--candidates must contain good, bad, or both.');
            }
            return kind;
          });
    if (
      candidateKinds.length === 0 ||
      candidateKinds.length > 2 ||
      new Set(candidateKinds).size !== candidateKinds.length
    ) {
      throw new Error('--candidates must contain good, bad, or both.');
    }
    const createdAt = new Date().toISOString();
    store.createRepairWorkflow({
      taskId: evidence.task.taskId,
      runId,
      failureFingerprint: evidence.task.failureFingerprint,
      status: 'planned',
      payload: { task: evidence.task, candidateKinds },
      createdAt,
      updatedAt: createdAt,
    });
    const result = await runAfterlifeWorker({
      store,
      runId,
      artifactsRoot: artifactsPath(dbPath),
      model,
      leaseDurationMs: configuredWorkerLeaseDuration(),
    });
    writeOutput(
      {
        runId,
        taskId: evidence.task.taskId,
        sourceExperimentRunId: sourceRunId,
        executionMode: mode,
        candidateKinds,
        result,
      },
      json,
      optionValue(args, '--output')
    );
    if (result.status === 'failed') process.exitCode = 1;
    return;
  }
  if (action === 'inspect') {
    const identifier = args[1];
    if (identifier === undefined)
      throw new Error('Usage: afterlife repair inspect <task-id|run-id>.');
    const workflow = findRepairWorkflow(store, identifier);
    if (workflow === null) throw new Error('Repair workflow was not found.');
    const artifacts = store.listArtifacts(workflow.runId);
    writeOutput(
      {
        workflow,
        run: store.getRun(workflow.runId),
        steps: store.listRepairWorkflowSteps(workflow.taskId),
        events: store.listRepairWorkflowEvents(workflow.taskId),
        externalOperations: store.listExternalOperations(workflow.runId),
        artifacts: artifacts.map((artifact) => ({
          id: artifact.id,
          name: artifact.name,
          logicalReference: artifact.logicalReference,
          digestSha256: artifact.digestSha256,
          sizeBytes: artifact.sizeBytes,
        })),
      },
      json,
      optionValue(args, '--output')
    );
    return;
  }
  if (action === 'export') {
    const identifier = args[1];
    if (identifier === undefined)
      throw new Error('Usage: afterlife repair export <task-id|run-id>.');
    const workflow = findRepairWorkflow(store, identifier);
    if (workflow === null) throw new Error('Repair workflow was not found.');
    const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
    const artifact = store
      .listArtifacts(workflow.runId)
      .find((entry) => entry.name === `repair-review-bundle-${workflow.taskId}`);
    if (artifact === undefined) throw new Error('The repair review bundle is not available yet.');
    const bundle = JSON.parse(
      artifactStore.read(workflow.runId, artifact.id).toString('utf8')
    ) as unknown;
    const outputPath = resolve(
      optionValue(args, '--output') ??
        join(dirname(dbPath), 'exports', 'repairs', `${workflow.taskId}.json`)
    );
    const basePath = outputPath.endsWith('.json') ? outputPath.slice(0, -5) : outputPath;
    const reviewArtifact = store
      .listArtifacts(workflow.runId)
      .find((entry) => entry.name === `repair-review-${workflow.taskId}`);
    if (reviewArtifact === undefined)
      throw new Error('The Markdown review document is not available.');
    const markdownPath = `${basePath}.md`;
    const markdown = artifactStore.read(workflow.runId, reviewArtifact.id).toString('utf8');
    const reviewablePatch = (
      bundle as { readonly reviewablePatch?: readonly { readonly patch?: unknown }[] }
    ).reviewablePatch?.find((entry) => typeof entry.patch === 'string')?.patch;
    const patchPath = `${basePath}.patch`;
    writeOutput(bundle, json, outputPath);
    writeOutput(markdown, false, markdownPath);
    if (typeof reviewablePatch === 'string' && reviewablePatch.length > 0) {
      writeOutput(reviewablePatch, false, patchPath);
    }
    if (json) {
      console.log(
        JSON.stringify({
          taskId: workflow.taskId,
          evidenceBundle: outputPath,
          reviewDocument: markdownPath,
          ...(typeof reviewablePatch === 'string' && reviewablePatch.length > 0
            ? { patch: patchPath }
            : {}),
        })
      );
    }
    return;
  }
  throw new Error(
    'Usage: afterlife repair <start|inspect|export|history> [source-run-id|task-id|run-id].'
  );
}

async function handleUniverseCommand(
  store: AfterlifeStore,
  root: string,
  dbPath: string,
  args: readonly string[],
  json: boolean
): Promise<void> {
  const action = args[0];
  const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
  if (action === 'show') {
    const runId = args[1];
    if (runId === undefined || runId.startsWith('--')) {
      throw new Error('Usage: afterlife universes show <run-id> [--json].');
    }
    const response = readUniverseComparison(store, artifactStore, runId);
    if (response === null) throw new Error('Universe comparison was not found.');
    writeOutput(
      json
        ? response
        : `Run ${response.comparison.runId}\n${renderUniverseComparisonTable(
            response.comparison.rows
          )}`,
      json
    );
    return;
  }
  if (action !== 'run') {
    throw new Error(
      'Usage: afterlife universes <run <experiment-run-id>|show <run-id>> [--boundary b] [--variant v] [--repair-run id|--candidate-workspace p] [--json].'
    );
  }
  const sourceRunId = args[1];
  if (sourceRunId === undefined || sourceRunId.startsWith('--')) {
    throw new Error(
      'Usage: afterlife universes run <experiment-run-id> [--boundary b] [--variant v] [--repair-run id|--candidate-workspace p] [--json].'
    );
  }
  const sourceRun = store.getRun(sourceRunId);
  if (
    sourceRun === null ||
    sourceRun.executionMode !== 'fixture_test' ||
    sourceRun.metadata.workflowType !== 'checkout-experiment'
  ) {
    throw new Error('Universes require a fixture_test checkout experiment run.');
  }
  const plan = objectValue(sourceRun.metadata.experimentPlan);
  const seed = plan?.seed;
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0) {
    throw new Error('The source experiment run has no valid deterministic seed.');
  }
  const boundary = checkoutBoundaryIdSchema.parse(
    optionValue(args, '--boundary') ?? 'after_payment_commit'
  );
  const variant = checkoutVariantSchema.parse(optionValue(args, '--variant') ?? 'seeded_teaching');
  const repairRunId = optionValue(args, '--repair-run');
  const candidateWorkspacePath = optionValue(args, '--candidate-workspace');
  if (repairRunId !== undefined) {
    const repairRun = store.getRun(repairRunId);
    if (repairRun === null || repairRun.metadata.workflowType !== 'repair') {
      throw new Error('--repair-run must identify a persisted repair run.');
    }
  }
  const model = optionValue(args, '--model') ?? configuredModel();
  const project = getOrCreateProject(store, root, model);
  const sourceRevision = currentRevision(root);
  const configurationHash = createConfigurationHash(root, model);
  const runId = createRun(store, project, 'fixture_test', root, {
    sourceRevision,
    configurationHash,
    metadata: {
      workflowType: 'universe-comparison',
      sourceRunId,
    },
  });
  store.updateRunStatus(runId, 'running');
  let candidateResolution: UniverseCandidateResolution | undefined;
  try {
    candidateResolution = await resolveUniverseCandidate(
      store,
      repairRunId,
      candidateWorkspacePath,
      root,
      artifactStore
    );
    const response = await runUniverseComparison({
      store,
      artifactStore,
      runId,
      sourceRunId,
      sourceRevision,
      configurationHash,
      workspaceRoot: root,
      variant,
      seed,
      boundary,
      ...(candidateResolution?.candidateWorkspace === undefined
        ? {}
        : { candidateWorkspace: candidateResolution.candidateWorkspace }),
      ...(candidateResolution?.unavailableReason === undefined
        ? {}
        : { candidateUnavailableReason: candidateResolution.unavailableReason }),
    });
    store.updateRunStatus(runId, 'completed');
    writeOutput(
      json ? response : `Run ${runId}\n${renderUniverseComparisonTable(response.comparison.rows)}`,
      json
    );
  } catch (error) {
    if (store.getExperimentCampaignForRun(runId)?.status === 'running') {
      store.updateExperimentCampaignStatus(runId, 'failed');
    }
    store.updateRunStatus(runId, 'failed');
    throw error;
  } finally {
    candidateResolution?.cleanup();
  }
}

async function handleLokiCommand(
  store: AfterlifeStore,
  root: string,
  dbPath: string,
  args: readonly string[],
  json: boolean
): Promise<void> {
  const action = args[0];
  if (action === 'run') {
    readLokiManifest(root);
    const model = optionValue(args, '--model') ?? configuredModel();
    const project = getOrCreateProject(store, root, model);
    const sourceRunId = randomUUID();
    const plan = createCheckoutPlan(['--variant', 'seeded_teaching', '--seed', '7'], sourceRunId);
    const sourceRevision = currentRevision(root);
    const configurationHash = createConfigurationHash(root, model);
    createRun(store, project, 'fixture_test', root, {
      id: sourceRunId,
      sourceRevision,
      configurationHash,
      metadata: {
        workflowType: 'checkout-experiment',
        experimentPlan: plan,
        lokiSource: true,
        executionLabel: 'FIXTURE_TEST',
      },
    });
    const sourceResult = await runAfterlifeWorker({
      store,
      runId: sourceRunId,
      artifactsRoot: artifactsPath(dbPath),
      model,
    });
    const sourceCampaign = store.getExperimentCampaignForRun(sourceRunId);
    if (sourceResult.status !== 'completed' || sourceCampaign?.status !== 'completed') {
      writeOutput(
        {
          status: 'failed',
          executionMode: 'FIXTURE_TEST',
          sourceRunId,
          sourceResult,
        },
        json,
        optionValue(args, '--output')
      );
      process.exitCode = 1;
      return;
    }
    const runId = createRun(store, project, 'fixture_test', root, {
      sourceRevision,
      configurationHash,
      metadata: {
        workflowType: 'repair',
        sourceExperimentRunId: sourceRunId,
        lokiRun: true,
        executionLabel: 'FIXTURE_TEST',
      },
    });
    const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
    const evidence = buildRepairEvidencePackage({
      store,
      artifactStore,
      repairRunId: runId,
      sourceExperimentRunId: sourceRunId,
      sourceRoot: root,
      maxRepairCandidates: LOKI_CANDIDATE_IDS.length,
    });
    const candidateKinds = [...LOKI_CANDIDATE_IDS];
    const createdAt = new Date().toISOString();
    store.createRepairWorkflow({
      taskId: evidence.task.taskId,
      runId,
      failureFingerprint: evidence.task.failureFingerprint,
      status: 'planned',
      payload: { task: evidence.task, candidateKinds, workflowType: 'loki' },
      createdAt,
      updatedAt: createdAt,
    });
    const result = await runAfterlifeWorker({
      store,
      runId,
      artifactsRoot: artifactsPath(dbPath),
      model,
    });
    writeOutput(
      {
        runId,
        taskId: evidence.task.taskId,
        sourceExperimentRunId: sourceRunId,
        executionMode: 'FIXTURE_TEST',
        candidateKinds,
        result,
      },
      json,
      optionValue(args, '--output')
    );
    if (result.status === 'failed') process.exitCode = 1;
    return;
  }
  if (action === 'report') {
    const runId = args[1];
    if (runId === undefined) throw new Error('Usage: afterlife loki report <run-id> [--json].');
    const manifest = readLokiManifest(root);
    const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
    const artifact = store
      .listArtifacts(runId)
      .find((entry) => entry.name.startsWith('loki-detection-matrix-'));
    const matrix =
      artifact === undefined
        ? createNotRunLokiMatrix(manifest, runId)
        : lokiDetectionMatrixSchema.parse(
            JSON.parse(artifactStore.read(runId, artifact.id).toString('utf8')) as unknown
          );
    if (matrix.runId !== runId) {
      throw new Error('The persisted LOKI detection matrix belongs to a different run.');
    }
    writeOutput(
      json ? matrix : renderLokiDetectionMatrix(matrix),
      json,
      optionValue(args, '--output')
    );
    return;
  }
  throw new Error('Usage: afterlife loki <run [--json]|report <run-id> [--json]>.');
}

function parseCampaignDuration(value: string): number {
  const match = /^(\d+)(ms|s|m|h)$/i.exec(value);
  if (match === null) throw new Error('Campaign durations must use ms, s, m, or h units.');
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier =
    unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 0;
  const duration = amount * multiplier;
  if (!Number.isSafeInteger(duration) || duration < 0) {
    throw new Error('Campaign duration must be a non-negative safe integer.');
  }
  return duration;
}

function parseCampaignRoles(value: string | undefined): string[] {
  const roles = value?.split(',').map((role) => role.trim()) ?? ['experiment_campaign'];
  return roles.map((role) => {
    if (role === 'agent_workflow') return 'agent_review';
    if (role === 'repair_workflow') return 'repair';
    return role;
  });
}

function campaignConfigFromArgs(args: readonly string[]) {
  const mode = optionValue(args, '--mode');
  const seed = optionValue(args, '--seed');
  if (mode === undefined || seed === undefined) {
    throw new Error('Campaign start requires --mode and --seed.');
  }
  const delayRange = optionValue(args, '--interrupt-delay-range') ?? '250ms,1500ms';
  const delays = delayRange.split(',');
  if (delays.length !== 2 || delays[0] === undefined || delays[1] === undefined) {
    throw new Error('--interrupt-delay-range must contain two durations separated by a comma.');
  }
  const probabilityText = optionValue(args, '--interrupt-probability') ?? '0';
  const probability = Number(probabilityText);
  if (!Number.isFinite(probability)) throw new Error('--interrupt-probability must be numeric.');
  return campaignConfigSchema.parse({
    durationMs: parseCampaignDuration(optionValue(args, '--duration') ?? '6h'),
    cycleIntervalMs: parseCampaignDuration(optionValue(args, '--cycle-interval') ?? '1s'),
    roles: parseCampaignRoles(optionValue(args, '--roles')),
    mode,
    seed: integerOption(args, '--seed', 0),
    maxInterruptions: integerOption(args, '--max-interruptions', 0),
    minInterruptionIntervalMs: parseCampaignDuration(
      optionValue(args, '--min-interruption-interval') ?? '0ms'
    ),
    interruptProbability: probability,
    interruptDelayRangeMs: [parseCampaignDuration(delays[0]), parseCampaignDuration(delays[1])],
    maxRecoveryAttempts: integerOption(args, '--max-recovery-attempts', 2),
    recoveryTimeoutMs: parseCampaignDuration(optionValue(args, '--recovery-timeout') ?? '2m'),
    maxModelRequests: integerOption(args, '--max-model-requests', 1000),
    maxConcurrentWorkers: integerOption(args, '--max-concurrent-workers', 1),
  });
}

async function handleCampaignCommand(
  store: AfterlifeStore,
  root: string,
  dbPath: string,
  args: readonly string[],
  json: boolean
): Promise<void> {
  const action = args[0];
  const campaignId = args[1];
  const artifactsRoot = artifactsPath(dbPath);
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  if (action === 'start') {
    const config = campaignConfigFromArgs(args);
    const controller = new AbortController();
    const onSignal = () => controller.abort();
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
    try {
      const campaign = await startSupervisedCampaign({
        store,
        repoRoot,
        workspaceRoot: root,
        dbPath,
        artifactsRoot,
        config,
        signal: controller.signal,
        onCampaignCreated: (id) => {
          process.stdout.write(`${id}\n`);
          for (const role of config.roles) {
            const expectedMode = expectedRunModeForRole(role, config.mode);
            if (expectedMode !== config.mode) {
              process.stdout.write(`${role} campaign runs use ${expectedMode}\n`);
            }
          }
        },
      });
      writeOutput(
        {
          campaignId: campaign.id,
          status: campaign.status,
          endReason: campaign.endReason,
          config: campaign.configJson,
        },
        json
      );
    } finally {
      process.off('SIGTERM', onSignal);
      process.off('SIGINT', onSignal);
    }
    return;
  }
  if (campaignId === undefined) {
    throw new Error('A campaign ID is required.');
  }
  if (action === 'resume') {
    const campaign = await resumeSupervisedCampaign({
      store,
      repoRoot,
      workspaceRoot: root,
      dbPath,
      artifactsRoot,
      campaignId,
    });
    writeOutput(
      { campaignId: campaign.id, status: campaign.status, endReason: campaign.endReason },
      json
    );
    return;
  }
  if (action === 'status') {
    const evidence = store.listCampaignEvidence(campaignId);
    if (evidence === null) throw new Error('Supervised campaign was not found.');
    writeOutput(evidence, json);
    return;
  }
  if (action === 'stop') {
    const campaign = store.getSupervisedCampaign(campaignId);
    if (campaign === null || !['running', 'stopping'].includes(campaign.status)) {
      throw new Error('Only a running campaign can be stopped.');
    }
    const command = store.enqueueCampaignCommand({
      campaignId,
      ownerId: campaign.supervisorOwnerId,
      fencingToken: campaign.supervisorFencingToken,
      command: 'stop',
      requestedBy: `cli:${process.pid}`,
    });
    writeOutput({ campaignId, commandId: command.id, status: command.status }, json);
    return;
  }
  if (action === 'verify') {
    const result = verifyCampaign(store, artifactsRoot, campaignId);
    writeOutput(result, json);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (action === 'export') {
    writeOutput(buildCampaignExport(store, artifactsRoot, campaignId), true);
    return;
  }
  if (action === 'report') {
    process.stdout.write(buildCampaignReport(store, campaignId));
    return;
  }
  throw new Error(
    'Usage: afterlife campaign <start|resume|status|stop|verify|export|report> [campaign-id].'
  );
}

async function handleCommand(command: string, args: readonly string[]): Promise<void> {
  const root = workspaceRoot(args);
  const dbPath = databasePath(root);
  const json = hasFlag(args, '--json');

  if (command === 'doctor') {
    await doctor(root, json);
    return;
  }

  if (command === 'notify' && args[0] === 'channels') {
    const config = loadNotifyConfig(root);
    writeOutput(
      { channels: listNotifyChannelStatuses(config.channels) },
      json,
      optionValue(args, '--output')
    );
    return;
  }

  mkdirSync(dirname(dbPath), { recursive: true });
  if (command === 'dispatch' && args[0] === 'run-due') {
    writeOutput(await runConfiguredDispatch(dbPath, artifactsPath(dbPath)), json);
    return;
  }
  const store = new AfterlifeStore(dbPath);
  try {
    if (command === 'init') {
      const project = getOrCreateProject(
        store,
        root,
        optionValue(args, '--model') ?? configuredModel()
      );
      writeOutput({ initialized: true, projectId: project.id, project: project.name }, json);
      return;
    }

    if (command === 'run') {
      await runOrResume(store, root, dbPath, args);
      return;
    }

    if (command === 'repair') {
      await handleRepairCommand(store, root, dbPath, args, json);
      return;
    }

    if (command === 'campaign') {
      await handleCampaignCommand(store, root, dbPath, args, json);
      return;
    }

    if (command === 'loki') {
      await handleLokiCommand(store, root, dbPath, args, json);
      return;
    }

    if (command === 'universes') {
      await handleUniverseCommand(store, root, dbPath, args, json);
      return;
    }

    if (command === 'notify') {
      await handleNotifyCommand(store, root, args, json);
      return;
    }

    if (command === 'plan') {
      if (args[0] !== 'checkout') {
        throw new Error('Usage: afterlife plan checkout [--variant reference|seeded_teaching].');
      }
      const plan = createCheckoutPlan(args);
      writeOutput(
        {
          plan,
          mandatoryCases: plan.cases.length,
          plannedBoundaries: plan.cases
            .filter((entry) => entry.boundaryId !== null)
            .map((entry) => entry.boundaryId),
          fixtureRevision: plan.fixtureRevision,
        },
        json
      );
      return;
    }

    if (command === 'experiment') {
      if (args[0] !== 'checkout') {
        throw new Error(
          'Usage: afterlife experiment checkout [--variant reference|seeded_teaching] [--run-id <uuid>].'
        );
      }
      const id = requestedRunId(args) ?? randomUUID();
      const plan = createCheckoutPlan(args, id);
      const model = optionValue(args, '--model') ?? configuredModel();
      const project = getOrCreateProject(store, root, model);
      const sourceRevision = currentRevision(root);
      const configurationHash = createConfigurationHash(root, model);
      createRun(store, project, 'fixture_test', root, {
        id,
        sourceRevision,
        configurationHash,
        metadata: {
          workflowType: 'checkout-experiment',
          experimentPlan: plan,
        },
      });
      const result = await runAfterlifeWorker({
        store,
        runId: id,
        artifactsRoot: artifactsPath(dbPath),
        model,
        leaseDurationMs: configuredWorkerLeaseDuration(),
      });
      const report = buildCheckoutCampaignReport(
        checkoutCampaignOptions(store, dbPath, id).options
      );
      writeOutput(
        {
          runId: id,
          variant: plan.variant,
          planDigest: plan.planDigest,
          result,
          report,
        },
        json,
        optionValue(args, '--output')
      );
      if (result.status !== 'completed') process.exitCode = 1;
      return;
    }

    if (command === 'matrix') {
      const runId = runIdArg(args);
      const context = checkoutCampaignOptions(store, dbPath, runId);
      const report = buildCheckoutCampaignReport(context.options);
      writeOutput(
        json ? report.matrix : matrixText(report.matrix),
        json,
        optionValue(args, '--output')
      );
      return;
    }

    if (command === 'failures') {
      const runId = runIdArg(args);
      const context = checkoutCampaignOptions(store, dbPath, runId);
      const report = buildCheckoutCampaignReport(context.options);
      writeOutput(
        json ? report.failures : failuresText(report.failures),
        json,
        optionValue(args, '--output')
      );
      return;
    }

    if (command === 'replay') {
      const experimentId = runIdArg(args);
      if (!/^[a-f0-9]{64}$/.test(experimentId)) {
        throw new Error('Experiment ID must be a canonical SHA-256 identifier.');
      }
      if (!hasFlag(args, '--execute')) {
        writeOutput(
          replayRecordedExperiment(
            store,
            new RunArtifactStore(store, artifactsPath(dbPath)),
            experimentId
          ),
          json
        );
        return;
      }
      const experimentCase = store.getExperimentCase(experimentId);
      if (experimentCase === null) {
        throw new Error('Experiment case was not found.');
      }
      const context = checkoutCampaignOptions(store, dbPath, experimentCase.runId);
      const ownerId = `replay-${process.pid}-${randomUUID()}`;
      const lease = store.acquireWorkerLease({
        runId: experimentCase.runId,
        ownerId,
        leaseDurationMs: 30_000,
      });
      if (lease === null) throw new Error('Another worker currently owns this campaign.');
      let leaseLost = false;
      const renewTimer = setInterval(() => {
        try {
          store.renewWorkerLease({
            runId: experimentCase.runId,
            ownerId,
            leaseDurationMs: 30_000,
            fencingToken: lease.fencingToken,
          });
        } catch {
          leaseLost = true;
        }
      }, 10_000);
      renewTimer.unref();
      const assertLease = () => {
        if (leaseLost) throw new Error('The replay worker lease was lost.');
        store.assertWorkerLease(experimentCase.runId, ownerId, lease.fencingToken);
      };
      try {
        const replay = await replayExperimentWithExecution({
          ...context.options,
          ownerId,
          assertLease,
          experimentId,
        });
        writeOutput(replay, json);
      } finally {
        clearInterval(renewTimer);
        store.releaseWorkerLease(experimentCase.runId, ownerId, lease.fencingToken);
      }
      return;
    }

    if (command === 'evidence') {
      const experimentId = runIdArg(args);
      if (!/^[a-f0-9]{64}$/.test(experimentId)) {
        throw new Error('Experiment ID must be a canonical SHA-256 identifier.');
      }
      const replay = replayRecordedExperiment(
        store,
        new RunArtifactStore(store, artifactsPath(dbPath)),
        experimentId
      );
      const outputRoot = resolve(
        optionValue(args, '--output') ?? join(dirname(dbPath), 'exports', 'experiments')
      );
      mkdirSync(outputRoot, { recursive: true, mode: 0o700 });
      const path = join(outputRoot, `${experimentId}.json`);
      const temporaryPath = `${path}.${randomUUID()}.tmp`;
      writeFileSync(temporaryPath, JSON.stringify(replay), { flag: 'wx', mode: 0o600 });
      renameSync(temporaryPath, path);
      writeOutput(
        { experimentId, path, attemptCount: replay.attempts.length, mode: replay.mode },
        json
      );
      return;
    }

    if (command === 'resume') {
      await runOrResume(store, root, dbPath, args, runIdArg(args));
      return;
    }

    if (command === 'runs') {
      const runs = store
        .listRuns()
        .sort((a, b) => compareCodeUnits(a.createdAt, b.createdAt) || compareCodeUnits(a.id, b.id))
        .map((run) => ({
          runId: run.id,
          projectId: run.projectId,
          status: run.status,
          executionMode: run.executionMode,
          sourceRevision: run.sourceRevision,
          attemptNumber: run.attemptNumber,
        }));
      writeOutput(runs, json);
      return;
    }

    if (command === 'status') {
      const run = store.getRun(runIdArg(args));
      if (run === null) {
        throw new Error('Run was not found.');
      }
      writeOutput(
        {
          runId: run.id,
          status: run.status,
          executionMode: run.executionMode,
          sourceRevision: run.sourceRevision,
          attemptNumber: run.attemptNumber,
          latestCheckpoint: store.getLatestCheckpoint(run.id)?.sequenceNumber ?? null,
          externalOperations: store.listExternalOperations(run.id).map((operation) => ({
            logicalKey: operation.logicalKey,
            serviceName: operation.serviceName,
            operationName: operation.operationName,
            status: operation.status,
            attemptNumber: operation.attemptNumber,
          })),
        },
        json
      );
      return;
    }

    if (command === 'events') {
      const runId = runIdArg(args);
      writeOutput(store.listRunEvents(runId), json);
      return;
    }

    if (command === 'inspect') {
      const runId = runIdArg(args);
      const run = store.getRun(runId);
      if (run === null) {
        throw new Error('Run was not found.');
      }
      const artifacts = store.listArtifacts(runId);
      const artifactStore = new RunArtifactStore(store, artifactsPath(dbPath));
      const reportArtifact = artifacts.find((artifact) => artifact.name === 'workflow-result.json');
      let result: unknown;
      if (reportArtifact !== undefined) {
        result = JSON.parse(
          artifactStore.read(runId, reportArtifact.id).toString('utf8')
        ) as unknown;
      }
      writeOutput(
        {
          runId,
          status: run.status,
          executionMode: run.executionMode,
          sourceRevision: run.sourceRevision,
          attemptNumber: run.attemptNumber,
          eventCount: store.listRunEvents(runId).length,
          recoveryReceipts: store.listRecoveryReceipts(runId),
          checkpoints: store.listWorkflowCheckpoints(runId).map((checkpoint) => ({
            sequenceNumber: checkpoint.sequenceNumber,
            nodeId: checkpoint.nodeId,
            completedNodes: checkpoint.completedNodes,
          })),
          externalOperations: store.listExternalOperations(runId).map((operation) => ({
            logicalKey: operation.logicalKey,
            serviceName: operation.serviceName,
            operationName: operation.operationName,
            status: operation.status,
            attemptNumber: operation.attemptNumber,
            failureDetails: operation.failureDetails,
          })),
          artifacts: artifacts.map((artifact) => ({
            id: artifact.id,
            name: artifact.name,
            version: artifact.version,
            logicalReference: artifact.logicalReference,
            digestSha256: artifact.digestSha256,
          })),
          ...(result === undefined ? {} : { result }),
        },
        json
      );
      return;
    }

    if (command === 'export') {
      const runId = runIdArg(args);
      const outputRoot = resolve(optionValue(args, '--output') ?? join(dirname(dbPath), 'exports'));
      const path = exportRunEventsJsonl(store, runId, outputRoot);
      writeOutput({ runId, path, eventCount: store.listRunEvents(runId).length }, json);
      return;
    }

    if (command === 'cancel') {
      const runId = runIdArg(args);
      const run = store.getRun(runId);
      if (run === null) {
        throw new Error('Run was not found.');
      }
      const cancelled = store.updateRunStatus(runId, 'cancelled');
      writeOutput({ runId, status: cancelled.status }, json);
      return;
    }

    throw new Error(`Unsupported command: ${command}`);
  } finally {
    store.close();
  }
}

export async function main(args: string[] = process.argv): Promise<void> {
  const command = args[2];
  if (command === undefined || command === 'help' || command === '--help') {
    writeOutput({ commands: COMMANDS }, hasFlag(args, '--json'));
    return;
  }
  try {
    await handleCommand(command, args.slice(3));
  } catch {
    console.error('Command failed. Sensitive provider details were withheld.');
    process.exitCode = 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  void main();
}
