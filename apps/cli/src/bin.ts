import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  executionModeSchema,
  compareCodeUnits,
  trustedChildPath,
  type Project,
} from '@afterlife/domain';
import { DEFAULT_AFTERLIFE_MODEL, createExecutionProvider } from '@afterlife/agents';
import { AfterlifeStore, RunArtifactStore, exportRunEventsJsonl } from '@afterlife/storage';
import { resolveExecutable, TirionAdapter, VortexAdapter } from '@afterlife/integrations';
import { runAfterlifeWorker } from '@afterlife/worker';
import { ProviderRegistry } from '@future-agi/omega-core';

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
] as const;

function optionValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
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
  const env: NodeJS.ProcessEnv = {
    PATH: trustedChildPath([git]),
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
  };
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

function createConfigurationHash(root: string, model: string): string {
  return createHash('sha256')
    .update(JSON.stringify({ project: basename(root), model, schemaVersion: 1 }))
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
  root: string
): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  store.saveRun({
    id,
    schemaVersion: 1,
    createdAt: now,
    correlationId: id,
    projectId: project.id,
    status: 'created',
    executionMode: mode,
    sequenceNumber: 0,
    sourceRevision: project.sourceRevision,
    configurationHash: project.configurationHash,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workspaceRoot: root },
  });
  return id;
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

function writeOutput(value: unknown, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (typeof value === 'string') {
    console.log(value);
    return;
  }
  console.log(JSON.stringify(value, null, 2));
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
  const runId =
    resumeRunId ??
    createRun(
      store,
      getOrCreateProject(store, root, optionValue(args, '--model') ?? configuredModel()),
      executionModeSchema.parse(optionValue(args, '--mode') ?? 'live'),
      root
    );
  const replayResponses = readReplayResponses(optionValue(args, '--replay-file'));
  const result = await runAfterlifeWorker({
    store,
    runId,
    artifactsRoot: artifactsPath(dbPath),
    resume: resumeRunId !== undefined,
    model: optionValue(args, '--model') ?? configuredModel(),
    ...(replayResponses === undefined ? {} : { replayResponses }),
  });
  writeOutput(result, hasFlag(args, '--json'));
  if (result.status === 'failed') {
    process.exitCode = 1;
  }
}

async function handleCommand(command: string, args: readonly string[]): Promise<void> {
  const root = workspaceRoot(args);
  const dbPath = databasePath(root);
  const json = hasFlag(args, '--json');

  if (command === 'doctor') {
    await doctor(root, json);
    return;
  }

  mkdirSync(dirname(dbPath), { recursive: true });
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
