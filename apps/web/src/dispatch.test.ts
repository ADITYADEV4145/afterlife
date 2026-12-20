import { describe, it, expect } from 'vitest';
import { validateDispatchProps } from './api/dispatch';
import { handoverText } from './api/contract';
import { artifactLayouts, reportArt, type ArtifactLayout } from './dispatch-artifacts';
import { sample } from './sample';
import { morningReportMarkdown } from './report-markdown';

describe('Dispatch view & contract', () => {
  it('exports the reproduction of the priority incident, not the selected run’s first incident', () => {
    const handover = sample.report.handover!;
    const priority = handover.priorityIncident!;
    const incident = sample.report.incident!;
    const report = {
      ...sample.report,
      runId: 'linked-repair',
      incident: { ...incident, id: 'different-incident', reproduction: 'Wrong steps' },
      priorityIncidentDetails: { ...incident, id: priority.id, reproduction: 'Priority steps' },
    };
    const markdown = morningReportMarkdown(report, handover, [], []);
    expect(markdown).toContain('Reproduction: Priority steps');
    expect(markdown).not.toContain('Wrong steps');
  });
  it('retains incident detail, interruption counts and recovery timing in the full report', () => {
    const report = {
      ...sample.report,
      recoveryReceipts: [{ ...sample.receipts[0]!, durationMs: 1500 }],
    };
    const markdown = morningReportMarkdown(report, report.handover!, [], []);
    expect(markdown).toContain('Source: SAMPLE');
    expect(markdown).toContain('Application interruptions: 1');
    expect(markdown).toContain('Worker interruptions: Not measured');
    expect(markdown).toContain(report.incident!.severityReason);
    expect(markdown).toContain('duration 1500 ms');
  });
  it('validates dispatch props correctly', () => {
    const valid = {
      report: {
        version: 1 as const,
        runId: 'run-1',
        generatedAt: '2026-12-19T02:00:00Z',
        headline: 'Test headline',
        summary: 'Test summary',
        stats: {
          applicationInterruptions: 1,
          workerInterruptions: 0,
          uniqueDefects: 2,
          repeatedFailures: 0,
          candidates: 3,
          acceptedForReview: 1,
        },
        incident: null,
        verified: { title: 'v', evidence: [] },
        rejected: { title: 'r', evidence: [] },
        recoveryReceipts: [],
        sonar: 'passed' as const,
        decisions: [],
        evidence: [],
        limitations: [],
      },
      isSample: true,
      mode: 'fixture_test' as const,
    };

    const parsed = validateDispatchProps(valid);
    expect(parsed.success).toBe(true);
  });

  it('keeps public exports allowlisted and preserves SAMPLE provenance in every layout', () => {
    const handover = sample.report.handover!;
    const publicCopy = handoverText(handover, 'PUBLIC');
    expect(publicCopy).toContain('[SAMPLE]');
    expect(publicCopy).not.toContain(handover.runId);
    expect(publicCopy).not.toContain(handover.nextAction);
    for (const layout of Object.keys(artifactLayouts) as ArtifactLayout[]) {
      const [width, height] = artifactLayouts[layout];
      const svg = reportArt(handover, layout);
      expect(svg).toContain(`width="${width}" height="${height}"`);
      expect(svg).toContain('SAMPLE FIXTURE');
      expect(svg).toContain('Not measured');
      expect(svg).not.toContain(handover.runId);
      expect(svg).not.toContain(handover.headline);
    }
  });
});
