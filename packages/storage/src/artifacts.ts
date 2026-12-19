import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Artifact, ExecutionMode } from '@afterlife/domain';
import type { AfterlifeStore } from './index.js';

export interface WriteArtifactInput {
  runId: string;
  name: string;
  contentType: string;
  bytes: Uint8Array;
  correlationId: string;
  sourceRevision: string;
  configurationHash: string;
  executionMode: ExecutionMode;
  attemptNumber: number;
  id?: string;
  createdAt?: string;
}

const safeSegmentPattern = /^[A-Za-z0-9_-]{1,128}$/;

function ensureContained(root: string, candidate: string): void {
  const path = relative(root, candidate);
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error('Artifact path escapes the configured root');
  }
}

function syncDirectory(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export class RunArtifactStore {
  private readonly rootPath: string;

  constructor(
    private readonly store: AfterlifeStore,
    rootPath: string
  ) {
    mkdirSync(rootPath, { recursive: true });
    this.rootPath = realpathSync(rootPath);
  }

  public write(input: WriteArtifactInput): Artifact {
    if (!safeSegmentPattern.test(input.runId)) {
      throw new Error('Run identifier is not a safe path segment');
    }
    if (!this.store.getRun(input.runId)) {
      throw new Error(`Run not found: ${input.runId}`);
    }

    const bytes = Buffer.from(input.bytes);
    const version =
      this.store
        .listArtifacts(input.runId)
        .filter((item) => item.name === input.name)
        .reduce((latest, item) => Math.max(latest, item.version), 0) + 1;
    const id = input.id ?? randomUUID();
    if (!safeSegmentPattern.test(id)) {
      throw new Error('Artifact identifier is not a safe path segment');
    }

    const directory = resolve(this.rootPath, input.runId);
    mkdirSync(directory, { recursive: true });
    const realDirectory = realpathSync(directory);
    ensureContained(this.rootPath, realDirectory);

    const targetPath = resolve(realDirectory, `${id}.v${version}.artifact`);
    ensureContained(this.rootPath, targetPath);
    const temporaryPath = resolve(realDirectory, `.${id}.${randomUUID()}.tmp`);
    const fd = openSync(temporaryPath, 'wx', 0o600);

    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }

    try {
      linkSync(temporaryPath, targetPath);
      unlinkSync(temporaryPath);
      syncDirectory(realDirectory);
    } catch (error) {
      try {
        unlinkSync(temporaryPath);
      } catch {
        // The temporary file may already have been removed.
      }
      try {
        unlinkSync(targetPath);
      } catch {
        // The target may not have been linked.
      }
      throw error;
    }

    const artifact: Artifact = {
      id,
      schemaVersion: 1,
      createdAt: input.createdAt ?? new Date().toISOString(),
      correlationId: input.correlationId,
      runId: input.runId,
      version,
      name: input.name,
      contentType: input.contentType,
      sizeBytes: bytes.byteLength,
      digestSha256: createHash('sha256').update(bytes).digest('hex'),
      logicalReference: `artifact:${id}`,
      sourceRevision: input.sourceRevision,
      configurationHash: input.configurationHash,
      executionMode: input.executionMode,
      attemptNumber: input.attemptNumber,
    };

    try {
      return this.store.saveArtifact(artifact);
    } catch (error) {
      unlinkSync(targetPath);
      syncDirectory(realDirectory);
      throw error;
    }
  }

  public read(runId: string, artifactId: string): Buffer {
    const artifact = this.store.getArtifact(artifactId);
    if (!artifact || artifact.runId !== runId) {
      throw new Error(`Artifact not found for run ${runId}: ${artifactId}`);
    }
    if (!safeSegmentPattern.test(runId) || !safeSegmentPattern.test(artifact.id)) {
      throw new Error('Artifact identifiers are not safe path segments');
    }

    const directory = resolve(this.rootPath, runId);
    const realDirectory = realpathSync(directory);
    ensureContained(this.rootPath, realDirectory);
    const path = resolve(realDirectory, `${artifact.id}.v${artifact.version}.artifact`);
    ensureContained(this.rootPath, path);
    const realPath = realpathSync(path);
    ensureContained(this.rootPath, realPath);
    if (!statSync(realPath).isFile()) {
      throw new Error('Artifact content is not a regular file');
    }

    const bytes = readFileSync(realPath);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (bytes.byteLength !== artifact.sizeBytes || digest !== artifact.digestSha256.toLowerCase()) {
      throw new Error(`Artifact integrity check failed for ${artifact.id}`);
    }
    return bytes;
  }
}
