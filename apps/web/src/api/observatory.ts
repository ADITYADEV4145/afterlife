import type { z } from 'zod';
import {
  campaignCommandRequestSchema,
  campaignCommandResponseSchema,
  campaignExportSchema,
  campaignKillPreviewSchema,
  universeReplayBundleSchema,
  type UniverseBundleReference,
} from './contract';
import { api, ApiError, handleResponse } from './client';

async function get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) {
  return handleResponse(await fetch(path, { signal }), schema);
}

const campaigns = '/api/v1/campaigns';
const campaignPath = (id: string) => campaigns + '/' + encodeURIComponent(id);

export const observatory = {
  campaigns: (signal?: AbortSignal) => get(campaigns, campaignExportSchema.array(), signal),
  async campaign(id: string, signal?: AbortSignal) {
    const result = await get(campaignPath(id), campaignExportSchema, signal);
    if (result.campaign.id !== id)
      throw new ApiError(200, 'Campaign does not match the selection.');
    return result;
  },
  preview: (id: string, signal?: AbortSignal) =>
    get(campaignPath(id) + '/kill-preview', campaignKillPreviewSchema, signal),
  async kill(id: string, confirmCampaignId: string, expectedWorkerIds: string[]) {
    const body = campaignCommandRequestSchema.parse({
      command: 'kill_all_agents',
      confirmCampaignId,
      expectedWorkerIds,
    });
    const response = await fetch(campaignPath(id) + '/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await handleResponse(response, campaignCommandResponseSchema);
    if (response.status !== 202 || result.campaignId !== id)
      throw new ApiError(
        response.status,
        'The API did not acknowledge the selected campaign command.'
      );
    return result;
  },
  async bundle(
    runId: string,
    sourceRunId: string,
    reference: UniverseBundleReference,
    signal: AbortSignal
  ) {
    const data = await get(
      api.artifactUrl(runId, reference.artifactId),
      universeReplayBundleSchema,
      signal
    );
    if (data.sourceRunId !== sourceRunId || data.universe !== reference.universe) {
      throw new ApiError(200, 'Replay bundle does not match the comparison.');
    }
    return data;
  },
};
