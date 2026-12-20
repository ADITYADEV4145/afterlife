import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import {
  listNotifyChannelStatuses,
  loadNotifyConfig,
  maskRecipient,
  notifyConfigSchema,
  reportOptionsSchema,
} from './config.js';
import { buildRunReportDigest, shouldSendReport } from './digest.js';
import {
  formatDiscordPayload,
  formatEmailPayload,
  formatIMessagePayload,
  formatSlackPayload,
  formatWhatsAppPayload,
} from './formatters.js';

const timestamp = '2026-12-19T12:00:00.000Z';
const sha256 = 'a'.repeat(64);

function seedRun(mode: 'live' | 'fixture_test' | 'recorded_replay' = 'fixture_test'): {
  readonly store: AfterlifeStore;
  readonly runId: string;
} {
  const store = new AfterlifeStore(':memory:');
  const projectId = randomUUID();
  const runId = randomUUID();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: timestamp,
    correlationId: runId,
    name: 'Notify fixture',
    sourceRevision: 'revision',
    configurationHash: sha256,
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    correlationId: runId,
    projectId,
    status: 'completed',
    executionMode: mode,
    sequenceNumber: 0,
    sourceRevision: 'revision',
    configurationHash: sha256,
    attemptNumber: 1,
    evidenceReferences: ['artifact:first', 'artifact:second', 'artifact:third'],
    metadata: {},
  });
  return { store, runId };
}

describe('notification configuration and digest', () => {
  it('preserves nested item limit defaults when the section is omitted', () => {
    expect(reportOptionsSchema.parse({}).itemLimits).toEqual({
      topIncident: 1,
      repairs: 5,
      recovery: 5,
      quality: 5,
      needsYou: 5,
      evidence: 8,
      limitations: 5,
    });
  });

  it('validates channels and rejects secret values where environment variable names are required', () => {
    const config = notifyConfigSchema.parse({
      channels: [
        {
          type: 'slack',
          id: 'slack-alerts',
          webhookUrlEnv: 'SLACK_WEBHOOK_URL',
        },
      ],
    });
    expect(config.channels).toHaveLength(1);
    expect(() =>
      notifyConfigSchema.parse({
        channels: [
          {
            type: 'slack',
            id: 'slack-alerts',
            webhookUrlEnv: 'https://hooks.slack.example/secret',
          },
        ],
      })
    ).toThrow();
  });

  it('loads an explicit config path and reports readiness without exposing recipient values', () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-notify-config-'));
    const configPath = join(directory, 'notify.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        channels: [
          {
            type: 'email',
            id: 'email-oncall',
            smtpUrlEnv: 'SMTP_URL',
            from: 'alerts@example.test',
            to: ['person@example.test'],
          },
          {
            type: 'imessage',
            id: 'imessage-oncall',
            to: ['+14155550123'],
          },
        ],
      }),
      'utf8'
    );
    try {
      const config = loadNotifyConfig(directory, { AFTERLIFE_NOTIFY_CONFIG: configPath });
      const statuses = listNotifyChannelStatuses(config.channels, {}, 'linux');
      expect(statuses).toEqual([
        expect.objectContaining({
          id: 'email-oncall',
          readiness: 'unconfigured',
          missingRequirements: ['SMTP_URL'],
          recipients: ['p•••@example.test'],
        }),
        expect.objectContaining({
          id: 'imessage-oncall',
          readiness: 'unavailable',
          recipients: ['+14•••0123'],
        }),
      ]);
      expect(JSON.stringify(statuses)).not.toContain('person@example.test');
      expect(JSON.stringify(statuses)).not.toContain('+14155550123');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('keeps the execution mode prominent and applies section filtering and list limits', () => {
    const { store, runId } = seedRun('recorded_replay');
    try {
      const options = reportOptionsSchema.parse({
        sections: ['evidence'],
        itemLimits: { evidence: 1 },
        timezone: 'UTC',
      });
      const digest = buildRunReportDigest(store, runId, options);
      expect(digest.sections.map((section) => section.key)).toEqual(['evidence']);
      expect(digest.sections[0]?.lines).toEqual([
        expect.stringContaining('artifact:first'),
        '+2 more',
      ]);
      expect(digest.plainText).toContain('EXECUTION MODE: RECORDED_REPLAY');
      expect(digest.markdown).toContain('EXECUTION MODE: RECORDED_REPLAY');
      expect(digest.shouldSend).toBe(true);
    } finally {
      store.close();
    }
  });

  it('summarizes measured Phase 2 violations, top failure groups, and recovery receipts', () => {
    const { store, runId } = seedRun();
    const campaignId = randomUUID();
    const experimentId = 'c'.repeat(64);
    const attemptId = randomUUID();
    try {
      store.saveExperimentCampaign({
        id: campaignId,
        runId,
        fixtureId: 'checkout',
        variant: 'seeded_teaching',
        contractVersion: '1.0.0',
        fixtureRevision: sha256,
        planDigest: 'b'.repeat(64),
        planJson: { fixtureId: 'checkout', caseCount: 1 },
        status: 'running',
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      store.saveExperimentCase({
        experimentId,
        campaignId,
        runId,
        caseDigest: 'd'.repeat(64),
        caseClass: 'control',
        boundaryId: null,
        status: 'planned',
        planJson: { scenario: 'normal_success' },
        activeAttemptId: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      store.beginExperimentCaseAttempt({
        experimentId,
        attemptId,
        ownerId: 'notify-unit-test',
        startedAt: timestamp,
      });
      store.completeExperimentCaseAttempt({
        attemptId,
        experimentId,
        ownerId: 'notify-unit-test',
        status: 'completed',
        outcome: 'violated',
        finishedAt: timestamp,
        resultJson: { outcome: 'violated', recoveryCompleted: true },
        artifactId: null,
        artifactDigest: null,
        evaluations: [
          {
            evaluationId: randomUUID(),
            attemptId,
            invariantId: 'I1',
            outcome: 'violated',
            payload: {
              invariantId: 'I1',
              contractVersion: '1.0.0',
              experimentId,
              attemptId,
              expected: { paymentCount: 1 },
              observed: { paymentCount: 2 },
              outcome: 'violated',
              explanation: 'The measured payment count exceeded the expected count.',
              evidenceReferences: ['artifact:synthetic'],
            },
          },
        ],
        finalCaseStatus: 'completed',
      });
      store.updateExperimentCampaignStatus(campaignId, 'completed', timestamp);
      store.saveExperimentFailureGroup({
        campaignId,
        fingerprint: 'e'.repeat(64),
        failureKind: 'application',
        invariantId: 'I1',
        firstObservedAt: timestamp,
        mostRecentlyObservedAt: timestamp,
        attemptCount: 1,
        violationCount: 1,
        reproductionRate: 1,
        classification: 'reproducible',
        evidenceQuality: 'complete',
        sourceRevision: 'revision',
        payload: {},
      });

      const digest = buildRunReportDigest(store, runId, {
        sections: ['stats', 'top_incident', 'recovery'],
        sendWhen: 'violations',
      });
      expect(digest.shouldSend).toBe(true);
      expect(digest.sections[0]?.lines.join(' ')).toContain(
        '1 cases (0 passed, 1 violated, 0 inconclusive)'
      );
      expect(digest.sections[1]?.lines.join(' ')).toContain('I1: 1 violation(s)');
      expect(digest.sections[2]?.lines.join(' ')).toContain('restart recovery completed');
    } finally {
      store.close();
    }
  });

  it('evaluates each sendWhen policy from measured report signals', () => {
    const signals = { hasViolations: true, needsHuman: false, repairsVerified: false };
    expect(shouldSendReport('always', signals)).toBe(true);
    expect(shouldSendReport('violations', signals)).toBe(true);
    expect(shouldSendReport('needs_human', signals)).toBe(false);
    expect(shouldSendReport('repairs_verified', signals)).toBe(false);
  });

  it('formats all supported channels with an execution-mode banner and escapes HTML', () => {
    const { store, runId } = seedRun();
    try {
      const digest = buildRunReportDigest(store, runId);
      expect(formatSlackPayload(digest).text).toContain('EXECUTION MODE: FIXTURE_TEST');
      expect(formatDiscordPayload(digest).content).toContain('EXECUTION MODE: FIXTURE_TEST');
      expect(formatDiscordPayload(digest).allowed_mentions.parse).toEqual([]);
      expect(
        formatWhatsAppPayload(digest, 'whatsapp:+14155550100', 'whatsapp:+14155550123').Body
      ).toContain('EXECUTION MODE: FIXTURE_TEST');
      expect(formatEmailPayload(digest).text).toContain('EXECUTION MODE: FIXTURE_TEST');
      expect(formatEmailPayload(digest).html).toContain('<strong>EXECUTION MODE: FIXTURE_TEST');
      expect(formatIMessagePayload(digest)).toContain('EXECUTION MODE: FIXTURE_TEST');
    } finally {
      store.close();
    }
  });

  it('masks phone and email recipients in every status representation', () => {
    expect(maskRecipient('whatsapp:+14155550123')).toBe('whatsapp:+14•••0123');
    expect(maskRecipient('person@example.test')).toBe('p•••@example.test');
  });
});
