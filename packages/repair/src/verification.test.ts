import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isSeededFixtureRepairExpectation,
  prepareCandidateWorkspaceDependencies,
  sanitizeSuiteOutputTail,
  stripSgrColors,
} from './verification.js';

const temporaryDirectories: string[] = [];

function makeTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-candidate-dependencies-'));
  temporaryDirectories.push(directory);
  return directory;
}

function createPackage(packageRoot: string): void {
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), '{}\n');
}

function createCandidateWorkspaces(root: string): void {
  for (const path of [
    'packages/domain',
    'packages/storage',
    'fixtures/checkout',
    'packages/experiments',
    'packages/integrations',
    'packages/agents',
    'packages/orchestration',
    'apps/worker',
    'apps/cli',
  ]) {
    mkdirSync(join(root, path), { recursive: true });
  }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('seeded fixture repair test expectation', () => {
  it('strips SGR sequences while preserving non-SGR escapes and plain text', () => {
    const escape = '\u001b';
    expect(stripSgrColors(`plain ${escape}[31mred${escape}[0m text ${escape}x`)).toBe(
      `plain red text ${escape}x`
    );
  });

  it('recognizes the unchanged integration assertion in colored Vitest output', () => {
    const output = [
      '\u001B[31m❯\u001B[39m tests/integration/checkout-experiment.test.ts',
      '\u001B[31m→ expected 0 to be greater than 0\u001B[39m',
      '\u001B[2m Test Files \u001B[22m\u001B[1m1 failed\u001B[22m | \u001B[32m1 passed\u001B[39m (2)',
      '\u001B[2m Tests \u001B[22m\u001B[1m1 failed\u001B[22m | \u001B[32m1 passed\u001B[22m (2)',
    ].join('\n');

    expect(isSeededFixtureRepairExpectation(output)).toBe(true);
  });

  it('does not accept unrelated integration failures or incomplete summaries', () => {
    const output = [
      'tests/integration/checkout-experiment.test.ts',
      'database is locked',
      'Test Files 1 failed | 1 passed (2)',
      'Tests 1 failed | 1 passed (2)',
    ].join('\n');

    expect(isSeededFixtureRepairExpectation(output)).toBe(false);
  });
});

describe('candidate suite output diagnostics', () => {
  it('bounds output to 16 KiB, strips SGR, and redacts secret environment values', () => {
    const escape = '\u001b';
    const env = {
      SERVICE_TOKEN: 'token-value',
      SIGNING_KEY: 'key-value',
      API_SECRET: 'secret-value',
      DB_PASSWORD: 'password-value',
      EMPTY_TOKEN: '',
      PUBLIC_SETTING: 'public-value',
    };
    const output = sanitizeSuiteOutputTail(
      `${'x'.repeat(17 * 1024)}${escape}[31m${env.SERVICE_TOKEN} ${env.SIGNING_KEY} ${env.API_SECRET} ${env.DB_PASSWORD} ${env.PUBLIC_SETTING}${escape}[0m`,
      env
    );

    expect(Buffer.byteLength(output, 'utf8')).toBeLessThanOrEqual(16 * 1024);
    expect(output).not.toContain(escape);
    expect(output).toContain('[REDACTED_SECRET]');
    for (const secret of [env.SERVICE_TOKEN, env.SIGNING_KEY, env.API_SECRET, env.DB_PASSWORD]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain(env.PUBLIC_SETTING);
  });
});

describe('candidate workspace dependencies', () => {
  it('links installed packages and keeps @afterlife workspaces local', () => {
    const root = makeTemporaryDirectory();
    const dependencyRoot = join(root, 'dependency-root');
    const dependencyModules = join(root, 'real-node-modules');
    const candidateRoot = join(root, 'candidate');
    mkdirSync(dependencyRoot, { recursive: true });
    mkdirSync(dependencyModules, { recursive: true });
    symlinkSync(dependencyModules, join(dependencyRoot, 'node_modules'), 'dir');
    createPackage(join(dependencyModules, 'zod'));
    mkdirSync(join(dependencyModules, '.bin'), { recursive: true });
    writeFileSync(join(dependencyModules, '.bin', 'vitest'), '#!/usr/bin/env node\n');
    createPackage(join(dependencyModules, '@scope', 'x'));
    createPackage(join(dependencyModules, '@afterlife', 'domain'));
    mkdirSync(candidateRoot, { recursive: true });
    createCandidateWorkspaces(candidateRoot);

    prepareCandidateWorkspaceDependencies(candidateRoot, dependencyRoot);

    const candidateModules = join(candidateRoot, 'node_modules');
    const zodLink = join(candidateModules, 'zod');
    const binLink = join(candidateModules, '.bin');
    const scopedNamespace = join(candidateModules, '@scope');
    const scopedPackageLink = join(scopedNamespace, 'x');
    const afterlifeDomainLink = join(candidateModules, '@afterlife', 'domain');
    expect(lstatSync(candidateModules).isDirectory()).toBe(true);
    expect(lstatSync(candidateModules).isSymbolicLink()).toBe(false);
    expect(lstatSync(zodLink).isSymbolicLink()).toBe(true);
    expect(resolve(dirname(zodLink), readlinkSync(zodLink))).toBe(join(dependencyModules, 'zod'));
    expect(lstatSync(binLink).isSymbolicLink()).toBe(true);
    expect(resolve(dirname(binLink), readlinkSync(binLink))).toBe(join(dependencyModules, '.bin'));
    expect(lstatSync(scopedNamespace).isDirectory()).toBe(true);
    expect(lstatSync(scopedNamespace).isSymbolicLink()).toBe(false);
    expect(lstatSync(scopedPackageLink).isSymbolicLink()).toBe(true);
    expect(realpathSync(scopedPackageLink)).toBe(
      realpathSync(join(dependencyModules, '@scope', 'x'))
    );
    expect(lstatSync(afterlifeDomainLink).isSymbolicLink()).toBe(true);
    expect(realpathSync(afterlifeDomainLink)).toBe(
      realpathSync(join(candidateRoot, 'packages/domain'))
    );
    expect(realpathSync(afterlifeDomainLink)).not.toBe(
      realpathSync(join(dependencyModules, '@afterlife', 'domain'))
    );
  });

  it('rejects conflicting pre-existing dependency entries', () => {
    const root = makeTemporaryDirectory();
    const dependencyRoot = join(root, 'dependency-root');
    const dependencyModules = join(dependencyRoot, 'node_modules');
    const candidateRoot = join(root, 'candidate');
    createPackage(join(dependencyModules, 'zod'));
    mkdirSync(join(dependencyModules, '.bin'), { recursive: true });
    mkdirSync(candidateRoot, { recursive: true });
    createCandidateWorkspaces(candidateRoot);
    createPackage(join(candidateRoot, 'node_modules', 'zod'));

    expect(() => prepareCandidateWorkspaceDependencies(candidateRoot, dependencyRoot)).toThrow(
      'Candidate dependency conflicts with zod.'
    );
  });
});
