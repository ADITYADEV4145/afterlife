import { z } from 'zod';
import { replayFrameSchema } from './contract';
import { ApiError, handleResponse } from './client';

const record = z.record(z.string(), z.unknown());
const campaign = z.object({
  campaign: z.object({ id: z.string() }).passthrough(),
  config: record,
  workers: z.array(record),
  interruptions: z.array(record),
  recoveryReceipts: z.array(record),
  verification: z.object({
    campaignId: z.string(),
    ok: z.boolean(),
    findings: z.array(z.string()),
  }),
});
const preview = z
  .array(
    z.object({
      id: z.string(),
      role: z.string(),
      pid: z.number().int().positive(),
      runId: z.string(),
      phase: z.string(),
    })
  )
  .refine((workers) => new Set(workers.map(({ id }) => id)).size === workers.length);
const command = z.strictObject({
  command: z.literal('kill_all_agents'),
  confirmCampaignId: z.string().min(1),
  expectedWorkerIds: z.array(z.string().min(1)).min(1),
});
const commandReceipt = z.object({
  id: z.string(),
  campaignId: z.string(),
  command: z.literal('kill_all_agents'),
  status: z.enum(['pending', 'applied', 'rejected']),
});
const lifecycle = z.enum([
  'PROPOSED',
  'GENERATING',
  'ANALYZING',
  'REPLAYING',
  'REJECTED',
  'VERIFIED',
  'INCONCLUSIVE',
  'BLOCKED',
  'NEEDS_HUMAN_REVIEW',
]);
const origin = z.enum(['live', 'fixture_test', 'recorded_replay', 'unknown']);
const omittedCitation = z.object({ index: z.number().int().nonnegative(), code: z.string() });
export const repairHistory = z.object({
  runId: z.string(),
  workflows: z.array(
    z.object({
      taskId: z.string(),
      runId: z.string(),
      origin,
      candidates: z.array(
        z.object({
          candidateId: z.string(),
          origin,
          startedAt: z.iso.datetime().nullable(),
          lifecycleTransitions: z.array(
            z.object({
              from: lifecycle.nullable(),
              to: lifecycle,
              occurredAt: z.iso.datetime(),
              reasonCodes: z.array(z.string()),
            })
          ),
          checks: z.array(z.object({ name: z.string(), status: z.string() })),
          blockingReasons: z.array(z.string()),
          phoenixCitationReview: z
            .object({
              droppedSourceReferences: z.array(omittedCitation),
              droppedFacts: z.array(omittedCitation),
            })
            .nullable(),
          tirionOperations: z.array(
            z.object({
              operationName: z.string(),
              status: z.string(),
              classification: z.string().nullable(),
              durationMs: z.number().int().nonnegative().nullable(),
            })
          ),
          evidenceReturnedToTirion: z.union([
            z.array(
              z.object({
                operationName: z.string(),
                name: z.string().max(64),
                digestSha256: z.string().regex(/^[a-f0-9]{64}$/i),
              })
            ),
            z.literal('none'),
          ]),
        })
      ),
    })
  ),
});
const universeKind = z.enum(['normal', 'interrupted', 'interrupted_retry', 'repaired', 'held_out']);
export const universes = z
  .object({
    runId: z.string(),
    universes: z
      .array(
        z.object({
          kind: universeKind,
          revision: z.string(),
          outcome: z.string(),
          frames: z.array(replayFrameSchema.extend({ stage: z.string().min(1) })).max(5000),
        })
      )
      .max(5),
  })
  .refine(({ universes }) => new Set(universes.map(({ kind }) => kind)).size === universes.length);

export type CampaignPreview = z.infer<typeof preview>;
export type Universes = z.infer<typeof universes>;

async function get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) {
  return handleResponse(await fetch('/api/v1/' + path, { signal }), schema);
}
function sameRun<T extends { runId: string }>(data: T, id: string) {
  if (data.runId !== id) throw new ApiError(200, 'Evidence does not match the selected run.');
  return data;
}
function campaignPath(id: string) {
  return 'campaigns/' + encodeURIComponent(id);
}
export const observatory = {
  campaigns: (signal?: AbortSignal) => get('campaigns', campaign.array(), signal),
  async campaign(id: string, signal?: AbortSignal) {
    const result = await get(campaignPath(id), campaign, signal);
    if (result.campaign.id !== id)
      throw new ApiError(200, 'Campaign does not match the selection.');
    return result;
  },
  preview: (id: string, signal?: AbortSignal) =>
    get(campaignPath(id) + '/kill-preview', preview, signal),
  async kill(
    id: string,
    confirmCampaignId: string,
    expectedWorkerIds: string[],
    signal?: AbortSignal
  ) {
    const body = command.parse({
      command: 'kill_all_agents',
      confirmCampaignId,
      expectedWorkerIds,
    });
    const response = await fetch('/api/v1/' + campaignPath(id) + '/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const result = await handleResponse(response, commandReceipt);
    if (response.status !== 202 || result.campaignId !== id)
      throw new ApiError(
        response.status,
        'The API did not acknowledge the selected campaign command.'
      );
    return result;
  },
  async repairs(id: string, signal?: AbortSignal) {
    return sameRun(
      await get('runs/' + encodeURIComponent(id) + '/repair-history', repairHistory, signal),
      id
    );
  },
  async universes(id: string, signal?: AbortSignal) {
    return sameRun(
      await get('runs/' + encodeURIComponent(id) + '/universes', universes, signal),
      id
    );
  },
};
