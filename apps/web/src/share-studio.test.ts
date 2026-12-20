import { describe, expect, it } from 'vitest';
import { sample } from './sample';
import { buildShareCaption, publicShareData, validShareHandles } from './views/share-studio';

describe('Share Studio public projection', () => {
  it('rejects an incomplete run or a report belonging to a different run', () => {
    expect(publicShareData({ ...sample.run, status: 'running' }, sample.report, true)).toBeNull();
    expect(publicShareData(sample.run, { ...sample.report, runId: 'other' }, true)).toBeNull();
    expect(publicShareData(sample.run, null, true)).toBeNull();
  });

  it('counts preserved checkpoint steps without treating missing evidence as zero', () => {
    const receipt = { ...sample.receipts[0], outcome: 'completed' as const, durationMs: 125 };
    const project = (recovery: typeof receipt) =>
      publicShareData(sample.run, { ...sample.report, recoveryReceipts: [recovery] }, false);

    expect(project(receipt)).toMatchObject({ recoveryDuration: 125, reusedActions: 2 });
    expect(project({ ...receipt, skippedSteps: [] })?.reusedActions).toBe(0);
    expect(project({ ...receipt, skippedSteps: undefined })?.reusedActions).toBeNull();
    expect(
      project({ ...receipt, skippedSteps: undefined, reused: ['recorded-action'] })?.reusedActions
    ).toBe(1);
  });

  it('strips private text, IDs, paths, and arbitrary numbers from the preview and draft', () => {
    const privateValue = 'private@example.test sk-unsafe /home/private/customer';
    const report = {
      ...sample.report,
      headline: privateValue,
      summary: privateValue,
      evidence: [privateValue],
      stats: { ...sample.report.stats, applicationInterruptions: 3, uniqueDefects: -42 },
    };
    const run = {
      ...sample.run,
      agents: sample.run.agents.map((agent) => ({ ...agent, task: privateValue })),
    };
    const model = publicShareData(run, report, true, sample.replay[0]);
    expect(model).toMatchObject({
      source: 'SAMPLE',
      interruptions: 3,
      failures: null,
      reviewable: 0,
      originalOrders: 0,
      repairedOrders: null,
    });
    const caption = buildShareCaption(
      model!,
      'Technical benchmark',
      'Technical launch thread',
      true,
      'From failure to evidence'
    );
    expect(caption).toContain('[SAMPLE]');
    expect(caption).toContain('3 application interruptions');
    expect(caption).toContain('not a throughput or performance benchmark');
    expect(caption).not.toContain('-42');
    expect(caption).not.toContain(privateValue);
    expect(JSON.stringify(model)).not.toContain(privateValue);
    expect(JSON.stringify(model)).not.toContain(report.runId);
  });

  it('uses distinct source labels, leaves missing comparison and recovery counts unknown, and validates optional handles', () => {
    for (const [mode, source] of [
      ['live', 'LIVE'],
      ['fixture_test', 'FIXTURE_TEST'],
      ['recorded_replay', 'RECORDED_REPLAY'],
    ] as const) {
      const model = publicShareData({ ...sample.run, mode }, sample.report, false, {
        ...sample.replay[0],
        incidentId: 'unrelated',
      });
      expect(model).toMatchObject({
        source,
        originalOrders: null,
        repairedOrders: null,
        recoveryDuration: null,
      });
    }
    expect(validShareHandles('X', ['', '@verified_name', ''])).toBe(true);
    expect(validShareHandles('X', ['private@example.test'])).toBe(false);
  });

  it('ignores invalid X handles for drafts that do not include them', () => {
    const handles = ['private@example.test'];
    expect(validShareHandles('LinkedIn', handles)).toBe(true);
    expect(validShareHandles('GitHub release notes', handles)).toBe(true);
    expect(validShareHandles('X', handles)).toBe(false);
  });
});
