import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import type { RepairTask } from './contracts.js';
import { describe, expect, it, vi } from 'vitest';
import { repairArtifactsAreAvailable, repairCandidateOriginIsIdentified } from './verification.js';

describe('repair origin and artifact gates', () => {
  it('requires a fixture patch digest and verifies referenced artifact bytes', () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-evidence-gates-'));
    const store = new AfterlifeStore(':memory:');
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    try {
      store.saveProject({
        id: projectId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        name: 'Evidence gate fixture',
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        evidenceReferences: [],
      });
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        projectId,
        status: 'created',
        executionMode: 'fixture_test',
        sequenceNumber: 0,
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: {},
      });
      const artifactStore = new RunArtifactStore(store, join(directory, 'artifacts'));
      const bytes = Buffer.from('recorded repair patch');
      const artifact = artifactStore.write({
        runId,
        name: 'repair-patch.json',
        contentType: 'application/json',
        bytes,
        correlationId: runId,
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        executionMode: 'fixture_test',
        attemptNumber: 1,
      });
      const patchArtifact = {
        artifactId: artifact.id,
        digestSha256: artifact.digestSha256,
      };
      const task = {} as unknown as RepairTask;
      const originInput = {
        executionMode: 'fixture_test' as const,
        task,
        runId,
        candidateId: 'fixture-candidate',
        fixtureLabel: 'fixture',
        patchArtifact,
        store,
        artifactStore,
      };

      expect(repairCandidateOriginIsIdentified(originInput)).toBe(true);
      expect(
        repairCandidateOriginIsIdentified({ ...originInput, patchArtifact: { digestSha256: '' } })
      ).toBe(false);
      expect(
        repairArtifactsAreAvailable({
          record: { patchArtifact },
          runId,
          store,
          artifactStore,
        })
      ).toBe(true);
      expect(
        repairArtifactsAreAvailable({
          record: {
            patchArtifact: {
              artifactId: artifact.id,
              digestSha256: createHash('sha256').update('different').digest('hex'),
            },
          },
          runId,
          store,
          artifactStore,
        })
      ).toBe(false);
      expect(
        repairArtifactsAreAvailable({
          record: {},
          runId,
          store,
          artifactStore,
        })
      ).toBe(false);
      expect(
        repairArtifactsAreAvailable({
          record: {
            patchArtifact: { artifactId: 'missing-artifact', digestSha256: 'd'.repeat(64) },
          },
          runId,
          store,
          artifactStore,
        })
      ).toBe(false);
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('requires a completed Tirion operation with session evidence for live origin', () => {
    const store = new AfterlifeStore(':memory:');
    const runId = randomUUID();
    const projectId = randomUUID();
    const candidateId = 'live-candidate';
    const task = {} as unknown as RepairTask;
    const input = {
      executionMode: 'live' as const,
      task,
      runId,
      candidateId,
      fixtureLabel: null,
      patchArtifact: null,
      store,
      artifactStore: {} as RunArtifactStore,
    };
    try {
      const now = new Date().toISOString();
      store.saveProject({
        id: projectId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        name: 'Live origin fixture',
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        evidenceReferences: [],
      });
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        projectId,
        status: 'created',
        executionMode: 'live',
        sequenceNumber: 0,
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: {},
      });
      expect(repairCandidateOriginIsIdentified(input)).toBe(false);
      store.saveExternalOperation({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        correlationId: runId,
        runId,
        logicalKey: 'live-candidate-generation',
        serviceName: 'tirion',
        operationName: 'repair_candidate_generation',
        status: 'completed',
        attemptNumber: 1,
        executionMode: 'live',
        payload: { candidateId },
        evidenceReferences: ['tirion-session:session-123'],
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
      });

      expect(repairCandidateOriginIsIdentified(input)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('requires a completed recorded replay attempt and its artifact reference', () => {
    const digestSha256 = createHash('sha256').update('recorded replay').digest('hex');
    const sourceRunId = 'recorded-source-run';
    const task = {
      sourceExperimentRunId: sourceRunId,
      minimalReproduction: { attemptId: 'recorded-attempt' },
    } as unknown as RepairTask;
    const store = {
      getExperimentCaseAttempt: vi.fn(() => ({
        experimentId: 'recorded-experiment',
        status: 'completed',
        artifactId: 'recorded-artifact',
        artifactDigest: digestSha256,
      })),
      getExperimentCampaignForRun: vi.fn(() => ({ id: 'recorded-campaign' })),
      getExperimentCase: vi.fn(() => ({ campaignId: 'recorded-campaign' })),
      getArtifact: vi.fn(() => ({
        runId: sourceRunId,
        digestSha256,
      })),
    } as unknown as AfterlifeStore;
    const artifactStore = {
      read: vi.fn(() => Buffer.from('recorded replay')),
    } as unknown as RunArtifactStore;

    expect(
      repairCandidateOriginIsIdentified({
        executionMode: 'recorded_replay',
        task,
        runId: 'repair-run',
        candidateId: 'recorded-candidate',
        fixtureLabel: null,
        patchArtifact: null,
        store,
        artifactStore,
      })
    ).toBe(true);
    expect(artifactStore.read).toHaveBeenCalledWith(sourceRunId, 'recorded-artifact');
  });
});
