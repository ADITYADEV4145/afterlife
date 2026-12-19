import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { AfterlifeStore } from './index.js';

function ensureContained(root: string, candidate: string): void {
  const path = relative(root, candidate);
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error('Event export path escapes the configured root');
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

export function exportRunEventsJsonl(
  store: AfterlifeStore,
  runId: string,
  outputRoot: string
): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) {
    throw new Error('Run identifier is not a safe path segment');
  }

  mkdirSync(outputRoot, { recursive: true });
  const root = realpathSync(outputRoot);
  const directory = resolve(root, 'runs');
  mkdirSync(directory, { recursive: true });
  const realDirectory = realpathSync(directory);
  ensureContained(root, realDirectory);

  const target = resolve(realDirectory, `${runId}.jsonl`);
  ensureContained(root, target);
  const temporary = resolve(realDirectory, `.${runId}.${randomUUID()}.tmp`);
  const contents = store
    .listRunEvents(runId)
    .map((event) => JSON.stringify(event))
    .join('\n');
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, contents.length ? `${contents}\n` : '');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }

  try {
    renameSync(temporary, target);
    syncDirectory(realDirectory);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      // The temporary file may already have been moved.
    }
    throw error;
  }
  return target;
}

export function reconcileRunEventsJsonl(
  store: AfterlifeStore,
  runId: string,
  outputRoot: string
): string {
  return exportRunEventsJsonl(store, runId, outputRoot);
}
