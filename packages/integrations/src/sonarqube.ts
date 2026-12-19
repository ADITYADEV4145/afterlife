import { qualityStatusSchema, type QualityStatus } from '@afterlife/domain';
import { z } from 'zod';

const analysisSearchSchema = z.object({
  analyses: z.array(
    z.object({
      key: z.string().optional(),
      date: z.string().optional(),
      revision: z.string().optional(),
    })
  ),
});

const qualityGateSchema = z.object({
  projectStatus: z.object({
    status: z.enum(['OK', 'ERROR', 'NONE', 'WARN']),
    analysisId: z.string().optional(),
  }),
});

export interface SonarQualityStatus {
  readonly status: QualityStatus;
  readonly projectKey: string;
  readonly expectedRevision?: string;
  readonly analyzedRevision?: string;
  readonly analysisId?: string;
  readonly analysisDate?: string;
  readonly gateValue?: string;
  readonly missingRequirement?: 'SONAR_TOKEN' | 'SONAR_PROJECT_KEY';
}

export interface SonarQubeAdapterOptions {
  readonly baseUrl?: string;
  readonly organization?: string;
  readonly projectKey?: string;
  readonly token?: string;
  readonly fetchImpl?: typeof fetch;
}

export class SonarQubeAdapter {
  private readonly baseUrl: string;
  private readonly organization: string | undefined;
  private readonly projectKey: string | undefined;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SonarQubeAdapterOptions = {}) {
    this.baseUrl = options.baseUrl ?? 'https://sonarcloud.io';
    this.organization = options.organization ?? process.env.SONAR_ORGANIZATION;
    this.projectKey = options.projectKey ?? process.env.SONAR_PROJECT_KEY;
    this.token = options.token ?? process.env.SONAR_TOKEN;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async qualityStatus(expectedRevision?: string): Promise<SonarQualityStatus> {
    const projectKey = this.projectKey ?? '';
    if (this.token === undefined || this.token.length === 0) {
      return { status: 'unavailable', projectKey, missingRequirement: 'SONAR_TOKEN' };
    }
    if (projectKey.length === 0) {
      return { status: 'unavailable', projectKey, missingRequirement: 'SONAR_PROJECT_KEY' };
    }

    const authorization = `Basic ${Buffer.from(`${this.token}:`).toString('base64')}`;
    const headers = { Authorization: authorization, Accept: 'application/json' };
    const analysisUrl = new URL('/api/project_analyses/search', this.baseUrl);
    analysisUrl.searchParams.set('project', projectKey);
    analysisUrl.searchParams.set('ps', '1');
    if (this.organization !== undefined && this.organization.length > 0) {
      analysisUrl.searchParams.set('organization', this.organization);
    }

    let analysisPayload: unknown;
    try {
      const response = await this.fetchImpl(analysisUrl, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        return { status: 'unavailable', projectKey };
      }
      analysisPayload = await response.json();
    } catch {
      return { status: 'unavailable', projectKey };
    }

    const analysisParsed = analysisSearchSchema.safeParse(analysisPayload);
    if (!analysisParsed.success) {
      return { status: 'unknown', projectKey };
    }
    const latestAnalysis = analysisParsed.data.analyses[0];
    if (latestAnalysis === undefined) {
      return {
        status: 'pending',
        projectKey,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      };
    }

    const currentRevision = latestAnalysis.revision;
    if (currentRevision === undefined) {
      return {
        status: 'unknown',
        projectKey,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(latestAnalysis.key === undefined ? {} : { analysisId: latestAnalysis.key }),
        ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
      };
    }
    if (expectedRevision === undefined) {
      return {
        status: 'unknown',
        projectKey,
        analyzedRevision: currentRevision,
        ...(latestAnalysis.key === undefined ? {} : { analysisId: latestAnalysis.key }),
        ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
      };
    }
    if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
      return {
        status: 'stale',
        projectKey,
        expectedRevision,
        analyzedRevision: currentRevision,
        ...(latestAnalysis.key === undefined ? {} : { analysisId: latestAnalysis.key }),
        ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
      };
    }

    const gateUrl = new URL('/api/qualitygates/project_status', this.baseUrl);
    gateUrl.searchParams.set('projectKey', projectKey);
    if (this.organization !== undefined && this.organization.length > 0) {
      gateUrl.searchParams.set('organization', this.organization);
    }

    let gatePayload: unknown;
    try {
      const response = await this.fetchImpl(gateUrl, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        return {
          status: 'unavailable',
          projectKey,
          ...(expectedRevision === undefined ? {} : { expectedRevision }),
          analyzedRevision: currentRevision,
          ...(latestAnalysis.key === undefined ? {} : { analysisId: latestAnalysis.key }),
          ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
        };
      }
      gatePayload = await response.json();
    } catch {
      return { status: 'unavailable', projectKey, analyzedRevision: currentRevision };
    }

    const gateParsed = qualityGateSchema.safeParse(gatePayload);
    if (!gateParsed.success) {
      return { status: 'unknown', projectKey, analyzedRevision: currentRevision };
    }
    const gate = gateParsed.data.projectStatus;
    if (
      gate.analysisId !== undefined &&
      latestAnalysis.key !== undefined &&
      gate.analysisId !== latestAnalysis.key
    ) {
      return {
        status: 'stale',
        projectKey,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        analyzedRevision: currentRevision,
        analysisId: gate.analysisId,
        ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
        gateValue: gate.status,
      };
    }
    const status = qualityStatusSchema.parse(
      gate.status === 'OK' ? 'passed' : gate.status === 'NONE' ? 'unknown' : 'failed'
    );
    return {
      status,
      projectKey,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      analyzedRevision: currentRevision,
      ...(latestAnalysis.key === undefined ? {} : { analysisId: latestAnalysis.key }),
      ...(latestAnalysis.date === undefined ? {} : { analysisDate: latestAnalysis.date }),
      gateValue: gate.status,
    };
  }
}
