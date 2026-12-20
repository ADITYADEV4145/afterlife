import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

export const LOKI_CANDIDATE_IDS = [
  'loki_retry_partial',
  'loki_incomplete_persistence',
  'loki_duplicate_notification',
  'loki_memory_dedupe',
] as const;

export type LokiCandidateId = (typeof LOKI_CANDIDATE_IDS)[number];

const candidateIdSchema = z.enum(LOKI_CANDIDATE_IDS);

const lokiManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  baselineProcessSha256: z.string().regex(/^[a-f0-9]{64}$/),
  mutants: z
    .array(
      z.strictObject({
        id: candidateIdSchema,
        patchFile: z.string().regex(/^loki_[a-z_]+\.patch$/),
        description: z.string().min(1).max(500),
        hypothesis: z.string().min(1).max(1000),
        expectedCases: z.array(z.string().min(1)).min(1),
        expectedInvariantIds: z.array(z.string().regex(/^I[1-9][0-9]*$/)).min(1),
        expectedDetectorsAreHypothesis: z.literal(true),
        expectedDetectors: z.array(z.string().min(1)).min(1),
      })
    )
    .length(LOKI_CANDIDATE_IDS.length),
});

export interface LokiManifestEntry {
  readonly id: LokiCandidateId;
  readonly patchFile: string;
  readonly patchDigestSha256: string;
  readonly description: string;
  readonly hypothesis: string;
  readonly expectedCases: readonly string[];
  readonly expectedInvariantIds: readonly string[];
  readonly expectedDetectorsAreHypothesis: true;
  readonly expectedDetectors: readonly string[];
}

export interface LokiManifest {
  readonly schemaVersion: 1;
  readonly baselineProcessSha256: string;
  readonly manifestDigestSha256: string;
  readonly mutants: readonly LokiManifestEntry[];
}

const targetProcessPath = 'fixtures/checkout/src/process.ts';

export function readLokiManifest(repoRoot: string): LokiManifest {
  const manifestPath = resolve(repoRoot, 'fixtures/checkout/loki/loki.json');
  const manifestBytes = readFileSync(manifestPath);
  const parsed = lokiManifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')) as unknown);
  const ids = parsed.mutants.map((mutant) => mutant.id);
  if (
    LOKI_CANDIDATE_IDS.some((id) => !ids.includes(id)) ||
    new Set(ids).size !== LOKI_CANDIDATE_IDS.length
  ) {
    throw new Error('The LOKI manifest must list every candidate exactly once.');
  }
  const mutants = parsed.mutants.map((mutant): LokiManifestEntry => {
    if (mutant.patchFile !== `${mutant.id}.patch`) {
      throw new Error(`The LOKI patch filename does not match ${mutant.id}.`);
    }
    const patchBytes = readFileSync(resolve(repoRoot, 'fixtures/checkout/loki', mutant.patchFile));
    const patch = patchBytes.toString('utf8');
    const filePaths = [
      ...patch.matchAll(/^diff --git a\/(.+) b\/(.+)$/gm),
      ...patch.matchAll(/^--- a\/(.+)$/gm),
      ...patch.matchAll(/^\+\+\+ b\/(.+)$/gm),
    ];
    if (
      filePaths.length === 0 ||
      filePaths.some((match) => match.slice(1).some((path) => path !== targetProcessPath))
    ) {
      throw new Error(`The LOKI patch ${mutant.patchFile} must edit only ${targetProcessPath}.`);
    }
    return {
      ...mutant,
      patchDigestSha256: createHash('sha256').update(patchBytes).digest('hex'),
    };
  });
  return {
    schemaVersion: 1,
    baselineProcessSha256: parsed.baselineProcessSha256,
    manifestDigestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
    mutants,
  };
}
