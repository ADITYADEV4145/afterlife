import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trustedChildPath } from '@afterlife/domain';
import {
  classifyTirionExit,
  doctorReportsMissingProvider,
  SonarQubeAdapter,
  TirionAdapter,
  VortexAdapter,
  type TirionProcessResult,
  type TirionProcessRunner,
} from './index.js';
import { runTirionProcess } from './tirion.js';

const roots: string[] = [];

function makeWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), 'afterlife-integration-'));
  roots.push(workspace);
  return workspace;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tirionResult(overrides: Partial<TirionProcessResult> = {}): TirionProcessResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: JSON.stringify({
      outcome: { status: 'completed' },
      exit_classification: 'success',
      session_id: 'session-fixture',
      model_steps: [{}],
      permissions: ['workspace'],
      final_text: 'The phrase fail-on-ask is not a permission denial.',
    }),
    stderr: '',
    timedOut: false,
    aborted: false,
    outputExceeded: false,
    ...overrides,
  };
}

describe('TirionAdapter', () => {
  it('caps child output and terminates the whole process group', async () => {
    const workspace = makeWorkspace();
    const result = await runTirionProcess({
      executable: process.execPath,
      args: ['-e', "process.stdout.write('0123456789abcdef'); setInterval(() => {}, 1000)"],
      cwd: workspace,
      env: { PATH: trustedChildPath([process.execPath]) },
      timeoutMs: 5000,
      maxOutputBytes: 8,
    });

    expect(result.outputExceeded).toBe(true);
    expect(Buffer.byteLength(result.stdout)).toBe(8);
    expect(result.signal).not.toBeNull();
  });

  it('applies the output limit across stdout and stderr together', async () => {
    const workspace = makeWorkspace();
    const result = await runTirionProcess({
      executable: process.execPath,
      args: [
        '-e',
        "process.stdout.write('12345'); process.stderr.write('67890'); setInterval(() => {}, 1000)",
      ],
      cwd: workspace,
      env: { PATH: trustedChildPath([process.execPath]) },
      timeoutMs: 5000,
      maxOutputBytes: 8,
    });

    expect(result.outputExceeded).toBe(true);
    expect(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr)).toBe(8);
    expect(result.signal).not.toBeNull();
  });

  it('enforces a wall-clock timeout on a child process', async () => {
    const workspace = makeWorkspace();
    const result = await runTirionProcess({
      executable: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      cwd: workspace,
      env: { PATH: trustedChildPath([process.execPath]) },
      timeoutMs: 25,
      maxOutputBytes: 128,
    });

    expect(result.timedOut).toBe(true);
    expect(result.signal).not.toBeNull();
  });

  it('limits inspection requests, denies write tools, and uses a sanitized child environment', async () => {
    const workspace = makeWorkspace();
    let invocation: Parameters<TirionProcessRunner>[0] | undefined;
    const runner: TirionProcessRunner = async (options) => {
      invocation = options;
      return tirionResult();
    };
    const adapter = new TirionAdapter({
      executable: process.execPath,
      workspaceRoots: [workspace],
      env: {
        PATH: '/usr/bin',
        HOME: '/home/runner',
        GOOGLE_API_KEY: 'never-forward-this',
        UNRELATED_ENV: 'not-forwarded',
      },
      runner,
    });

    const result = await adapter.run({
      workspace,
      prompt: 'Inspect current behavior.',
      mode: 'inspect',
    });

    expect(result).toMatchObject({
      classification: 'success',
      exitCode: 0,
      modelRequests: 1,
      sessionId: 'session-fixture',
    });
    expect(invocation?.args).toContain('--max-model-requests');
    expect(invocation?.args[invocation.args.indexOf('--max-model-requests') + 1]).toBe('4');
    expect(invocation?.args.slice(0, 2)).toEqual(['-C', workspace]);
    expect(invocation?.args).toContain('--deny-tool');
    expect(invocation?.args).toContain('write_file');
    expect(invocation?.args).toContain('edit_file');
    expect(invocation?.args).toContain('shell');
    expect(invocation?.args).toContain('--ephemeral');
    expect(invocation?.args).toContain('--no-subagents');
    expect(invocation?.env.GOOGLE_API_KEY).toBeUndefined();
    expect(invocation?.env.UNRELATED_ENV).toBeUndefined();
    expect(invocation?.env.HOME).toBe('/home/runner');
  });

  it('counts numeric model_steps from completed Tirion results', async () => {
    const workspace = makeWorkspace();
    const adapter = new TirionAdapter({
      executable: process.execPath,
      workspaceRoots: [workspace],
      runner: async () =>
        tirionResult({
          stdout: JSON.stringify({
            outcome: { status: 'completed' },
            exit_classification: 'success',
            model_steps: 2,
          }),
        }),
    });

    await expect(
      adapter.run({ workspace, prompt: 'Edit the allowed file and stop.', maxModelRequests: 32 })
    ).resolves.toMatchObject({ classification: 'success', modelRequests: 2 });
  });

  it('keeps a step-limit Tirion result incomplete', async () => {
    const workspace = makeWorkspace();
    const adapter = new TirionAdapter({
      executable: process.execPath,
      workspaceRoots: [workspace],
      runner: async () =>
        tirionResult({
          exitCode: 1,
          stdout: JSON.stringify({
            outcome: { status: 'incomplete', reason: 'step_limit' },
            exit_classification: 'incomplete',
            model_steps: 1,
          }),
        }),
    });

    await expect(
      adapter.run({ workspace, prompt: 'Edit the allowed file and stop.' })
    ).resolves.toMatchObject({ classification: 'incomplete', modelRequests: 1 });
  });

  it('rejects workspaces outside approved roots before invoking the process', async () => {
    const approved = makeWorkspace();
    const unapproved = makeWorkspace();
    const runner = vi.fn<TirionProcessRunner>();
    const adapter = new TirionAdapter({
      executable: process.execPath,
      workspaceRoots: [approved],
      runner,
    });

    await expect(adapter.run({ workspace: unapproved, prompt: 'Do not run.' })).rejects.toThrow(
      'outside the approved'
    );
    expect(runner).not.toHaveBeenCalled();
  });

  it('classifies permission, interruption, provider, and missing-provider result metadata', () => {
    expect(classifyTirionExit(2, { outcome: { status: 'permission_denied' } })).toBe(
      'permission_denied'
    );
    expect(classifyTirionExit(1, { outcome: { status: 'interrupted' } })).toBe('incomplete');
    expect(classifyTirionExit(1, { error: { code: 'RESOURCE_EXHAUSTED' } })).toBe('provider_error');
    expect(
      classifyTirionExit(0, {
        outcome: { status: 'completed' },
        permissions: ['workspace'],
        final_text: 'The phrase fail-on-ask is not a permission denial.',
      })
    ).toBe('success');
    expect(
      doctorReportsMissingProvider({
        checks: { provider: { status: 'not_configured' } },
      })
    ).toBe(true);
    expect(doctorReportsMissingProvider({ checks: { provider: { status: 'ready' } } })).toBe(false);
  });

  it('keeps Vortex readiness independent of Sonar quality-gate status', async () => {
    const workspace = makeWorkspace();
    const tirion = {
      vortexStatus: vi.fn(async () => ({ status: 'ready' as const })),
    } as unknown as TirionAdapter;

    await expect(new VortexAdapter(tirion).detect(workspace)).resolves.toEqual({
      status: 'ready',
    });
    expect(tirion.vortexStatus).toHaveBeenCalledWith(workspace);
  });
});

describe('SonarQubeAdapter', () => {
  it('reports missing credentials without making a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const adapter = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: '',
      fetchImpl,
    });

    await expect(adapter.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'unavailable',
      missingRequirement: 'SONAR_TOKEN',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a quality gate only for the requested source revision', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe(
        `Basic ${Buffer.from('test-token:').toString('base64')}`
      );
      const url = new URL(String(input));
      if (url.pathname === '/api/project_analyses/search') {
        return Response.json({
          analyses: [{ key: 'analysis-1', date: '2026-12-19T00:00:00Z', revision: 'revision-1' }],
        });
      }
      return Response.json({ projectStatus: { status: 'OK', analysisId: 'analysis-1' } });
    });
    const adapter = new SonarQubeAdapter({
      organization: 'example-org',
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl,
    });

    await expect(adapter.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'passed',
      analyzedRevision: 'revision-1',
      gateValue: 'OK',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('marks an older analysis stale and does not trust its gate result', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        analyses: [{ key: 'analysis-old', revision: 'revision-old' }],
      })
    );
    const adapter = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl,
    });

    await expect(adapter.qualityStatus('revision-new')).resolves.toMatchObject({
      status: 'stale',
      expectedRevision: 'revision-new',
      analyzedRevision: 'revision-old',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps a failed quality gate separately from freshness', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ analyses: [{ key: 'analysis-1', revision: 'revision-1' }] })
      )
      .mockResolvedValueOnce(
        Response.json({ projectStatus: { status: 'ERROR', analysisId: 'analysis-1' } })
      );
    const adapter = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl,
    });

    await expect(adapter.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'failed',
      analyzedRevision: 'revision-1',
      gateValue: 'ERROR',
    });
  });

  it('returns pending when no analysis exists', async () => {
    const adapter = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl: async () => Response.json({ analyses: [] }),
    });

    await expect(adapter.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('returns unknown for malformed analysis data and unavailable for a failed API request', async () => {
    const malformed = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl: async () => Response.json({ unexpected: [] }),
    });
    await expect(malformed.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'unknown',
    });

    const unavailable = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl: async () => new Response('', { status: 503 }),
    });
    await expect(unavailable.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'unavailable',
    });
  });

  it('marks a quality-gate response stale when its analysis ID differs from the latest analysis', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ analyses: [{ key: 'analysis-latest', revision: 'revision-1' }] })
      )
      .mockResolvedValueOnce(
        Response.json({ projectStatus: { status: 'OK', analysisId: 'analysis-older' } })
      );
    const adapter = new SonarQubeAdapter({
      projectKey: 'example_project',
      token: 'test-token',
      fetchImpl,
    });

    await expect(adapter.qualityStatus('revision-1')).resolves.toMatchObject({
      status: 'stale',
      analysisId: 'analysis-older',
    });
  });
});
