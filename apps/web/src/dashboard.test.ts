import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  executionModeSchema,
  sonarStatusSchema,
  startRequestSchema,
  workerRequestSchema,
  receiptSchema,
} from './api/contract';
import {
  normalizeAndDedupFrames,
  reconstructState,
  findAlignedFrame,
  changedFields,
  type ReplayFrame,
} from './replay';
import { mergeEvents } from './api/client';
import { sample } from './sample';
import { NightSummary } from './views/overview';

describe('dashboard schemas and replay logic', () => {
  it.each([
    ['live', 'Last night:', 'LIVE'],
    ['fixture_test', 'Fixture campaign:', 'TEST FIXTURE'],
    ['recorded_replay', 'Recorded replay:', 'RECORDED REPLAY'],
  ] as const)('uses the %s briefing prefix and keeps the mode badge', (mode, prefix, badge) => {
    const html = renderToStaticMarkup(
      createElement(NightSummary, {
        run: { ...sample.run, mode },
        mode: badge,
        sample: false,
      })
    );
    expect(html).toContain(`<strong>${prefix}</strong>`);
    expect(html).toContain(badge);
    if (mode !== 'live') expect(html).not.toContain('Last night:');
  });

  it('executionModeSchema exact accepted and invalid statuses', () => {
    expect(executionModeSchema.parse('live')).toBe('live');
    expect(executionModeSchema.parse('fixture_test')).toBe('fixture_test');
    expect(executionModeSchema.parse('recorded_replay')).toBe('recorded_replay');
    expect(() => executionModeSchema.parse('sample')).toThrow();
  });

  it('sonarStatusSchema exact accepted statuses', () => {
    const valid = ['pending', 'passed', 'failed', 'unavailable', 'stale', 'unknown'];
    for (const status of valid) {
      expect(sonarStatusSchema.parse(status)).toBe(status);
    }
    expect(() => sonarStatusSchema.parse('invalid')).toThrow();
  });

  it('strict startRequestSchema rejects recorded_replay', () => {
    const valid = {
      idempotencyKey: 'key_123',
      projectId: 'proj_123',
      mode: 'live',
    };
    expect(startRequestSchema.parse(valid)).toEqual(valid);

    const invalidMode = {
      idempotencyKey: 'key_123',
      projectId: 'proj_123',
      mode: 'recorded_replay',
    };
    expect(() => startRequestSchema.parse(invalidMode)).toThrow();

    const extraneousField = {
      idempotencyKey: 'key_123',
      projectId: 'proj_123',
      mode: 'live',
      extra: true,
    };
    expect(() => startRequestSchema.parse(extraneousField)).toThrow();
  });

  it('workerRequestSchema rejects extraneous pid', () => {
    const valid = {
      idempotencyKey: 'key_123',
      workerId: 'worker_123',
    };
    expect(workerRequestSchema.parse(valid)).toEqual(valid);

    const withPid = {
      idempotencyKey: 'key_123',
      workerId: 'worker_123',
      pid: 1234,
    };
    expect(() => workerRequestSchema.parse(withPid)).toThrow();
  });

  it('receiptSchema requires explicit nullable duplicateEffects', () => {
    const baseReceipt = {
      id: 'rec_1',
      runId: 'run_1',
      previousWorkerId: null,
      newWorkerId: null,
      checkpoint: null,
      workflowId: null,
      completedBefore: [],
      reused: [],
      newlyCompleted: [],
      retried: [],
      ambiguous: [],
      interruptedAttempts: [],
      reconciled: [],
      remaining: [],
      durationMs: 100,
    };

    expect(() => receiptSchema.parse(baseReceipt)).toThrow();
    expect(receiptSchema.parse({ ...baseReceipt, duplicateEffects: null })).toBeDefined();
    expect(receiptSchema.parse({ ...baseReceipt, duplicateEffects: 0 })).toBeDefined();
  });

  it('normalizeAndDedupFrames tests independent of time, exact duplicate accepted, conflicting ID and sequence rejected', () => {
    const f1: ReplayFrame = { id: 'f1', sequence: 0, kind: 'event' };
    const f2: ReplayFrame = { id: 'f2', sequence: 1, kind: 'event' };

    const sorted = normalizeAndDedupFrames([f2, f1]);
    expect(sorted.map((f) => f.id)).toEqual(['f1', 'f2']);

    const duplicated = normalizeAndDedupFrames([f1, f1, f2]);
    expect(duplicated.map((f) => f.id)).toEqual(['f1', 'f2']);

    const conflictId: ReplayFrame = { id: 'f1', sequence: 0, kind: 'different' };
    expect(() => normalizeAndDedupFrames([f1, conflictId])).toThrow();

    const conflictSeq: ReplayFrame = { id: 'f3', sequence: 0, kind: 'event' };
    expect(() => normalizeAndDedupFrames([f1, conflictSeq])).toThrow();
  });

  it('reconstructState sparse patches preserving unknown vs 0 and explicit null, invalid deep link reducer throws', () => {
    const frames: ReplayFrame[] = [
      {
        id: 'f1',
        sequence: 0,
        kind: 'init',
        state: {
          orderCount: 5,
          paymentLedger: [{ id: 'p1', status: 'pending', amountMinor: 100 }],
        },
      },
      {
        id: 'f2',
        sequence: 1,
        kind: 'update',
        state: {
          orderCount: 0,
          paymentLedger: null,
        },
      },
    ];

    const state = reconstructState(frames);
    expect(state.orderCount).toBe(0);
    expect(state.paymentLedger).toBeNull();

    expect(() => reconstructState(frames, 'nonexistent')).toThrow();
  });

  it('semantic alignment with unmatched event never date, structural diff stable object key order', () => {
    const baseFrame: ReplayFrame = { id: 'f1', sequence: 0, kind: 'action', operationId: 'op_1' };
    const candidates: ReplayFrame[] = [
      { id: 'c1', sequence: 1, kind: 'other', operationId: 'op_1' },
      { id: 'c2', sequence: 2, kind: 'action', operationId: 'op_2' },
    ];

    const aligned = findAlignedFrame(baseFrame, candidates);
    expect(aligned).toEqual(candidates[0]);
    expect(
      findAlignedFrame({ ...baseFrame, operationId: 'different' }, candidates)
    ).toBeUndefined();

    const s1 = {
      paymentLedger: null,
      orderCount: 1,
      inventory: null,
      confirmationCount: null,
      applicationState: 'a',
    };
    const s2 = {
      orderCount: 1,
      paymentLedger: null,
      inventory: null,
      confirmationCount: null,
      applicationState: 'a',
    };
    expect(changedFields(s1, s2)).toEqual([]);
  });

  it('mergeEvents tests overlaps and order', () => {
    const existing = [
      { id: 'e1', runId: 'r1', sequence: 1, kind: 'k1', timestamp: 't1', title: 't1' },
      { id: 'e2', runId: 'r1', sequence: 2, kind: 'k2', timestamp: 't2', title: 't2' },
    ];
    const incoming = [
      { id: 'e2', runId: 'r1', sequence: 2, kind: 'k2', timestamp: 't2', title: 't2' },
      { id: 'e3', runId: 'r1', sequence: 3, kind: 'k3', timestamp: 't3', title: 't3' },
    ];
    const merged = mergeEvents(existing, incoming);
    expect(merged.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
  });
});
