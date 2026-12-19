import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCandidateCommand } from './workspace.js';

const temporaryDirectories: string[] = [];

function makeCandidateRoot(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-command-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('candidate command temporary directories', () => {
  it('uses a private external temp directory and removes it after exit', async () => {
    const cwd = makeCandidateRoot();
    const result = await runCandidateCommand({
      executable: process.execPath,
      args: [
        '-e',
        "const fs = require('node:fs'); const path = process.env.TMPDIR; process.stdout.write(`${path}|${(fs.statSync(path).mode & 0o777).toString(8)}`);",
      ],
      cwd,
    });
    const [temporaryDirectory, mode] = result.stdout.split('|');

    expect(result.exitCode).toBe(0);
    expect(dirname(temporaryDirectory ?? '')).toBe(tmpdir());
    expect(temporaryDirectory).not.toContain(cwd);
    expect(temporaryDirectory).not.toContain(process.cwd());
    expect(mode).toBe('700');
    expect(existsSync(temporaryDirectory ?? '')).toBe(false);
  });

  it('removes the private temp directory when the child cannot be spawned', async () => {
    const cwd = makeCandidateRoot();
    const tempRoot = makeCandidateRoot();
    const originalTempDirectory = process.env.TMPDIR;
    process.env.TMPDIR = tempRoot;

    try {
      await expect(
        runCandidateCommand({
          executable: join(cwd, 'missing-executable'),
          args: [],
          cwd,
        })
      ).rejects.toMatchObject({ code: 'ENOENT' });

      expect(readdirSync(tempRoot)).toEqual([]);
      expect(existsSync(join(cwd, '.afterlife'))).toBe(false);
    } finally {
      if (originalTempDirectory === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = originalTempDirectory;
    }
  });
});
