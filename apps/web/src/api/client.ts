import { z } from 'zod';
import {
  healthSchema,
  projectSchema,
  runSchema,
  runEventSchema,
  experimentSchema,
  incidentSchema,
  replaySchema,
  universeComparisonResponseSchema,
  candidateSchema,
  repairHistorySchema,
  supervisorSchema,
  receiptSchema,
  reportSchema,
  listOf,
  startRequest,
  workerRequest,
  type Health,
  type Project,
  type Run,
  type RunEvent,
  type Experiment,
  type Incident,
  type Replay,
  type UniverseComparisonResponse,
  type Candidate,
  type RepairHistory,
  type Supervisor,
  type Receipt,
  type Report,
  type StartRequest,
  type WorkerRequest,
  type ListOf,
} from './contract';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function handleResponse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) {
    let errorData: unknown;
    try {
      errorData = JSON.parse(await response.text()) as unknown;
    } catch {
      errorData = undefined;
    }
    const message =
      typeof errorData === 'object' && errorData !== null && 'message' in errorData
        ? String((errorData as { message: unknown }).message)
        : response.statusText || `HTTP error ${response.status}`;
    throw new ApiError(response.status, message, errorData);
  }

  const json: unknown = await response.json().catch(() => undefined);
  const result = schema.safeParse(json);
  if (!result.success)
    throw new ApiError(response.status, 'Invalid or incompatible dashboard data.');
  return result.data;
}

async function pages<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal
): Promise<ListOf<T>> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const url = new URL(path, window.location.origin);
    if (cursor) url.searchParams.set('cursor', cursor);
    const result: ListOf<T> = await handleResponse(await fetch(url, { signal }), listOf(schema));
    items.push(...result.items);
    cursor = result.nextCursor;
    if (!cursor) return { items, nextCursor: null };
    if (seen.has(cursor))
      throw new ApiError(200, 'The dashboard API repeated a pagination cursor.');
    seen.add(cursor);
  }
  throw new ApiError(200, 'The dashboard API exceeded the page limit.');
}

export function mergeEvents(existingEvents: RunEvent[], newEvents: RunEvent[]): RunEvent[] {
  const map = new Map<string, RunEvent>();
  const sequences = new Set<number>();
  for (const ev of [...existingEvents, ...newEvents]) {
    if (map.has(ev.id) || sequences.has(ev.sequence)) continue;
    map.set(ev.id, ev);
    sequences.add(ev.sequence);
  }
  const merged = Array.from(map.values());
  merged.sort((a, b) => {
    if (a.sequence !== b.sequence) {
      return a.sequence - b.sequence;
    }
    return a.id.localeCompare(b.id);
  });
  return merged;
}

export const api = {
  async health(signal?: AbortSignal): Promise<Health> {
    const res = await fetch('/api/v1/health', { signal });
    return handleResponse(res, healthSchema);
  },

  async projects(signal?: AbortSignal): Promise<ListOf<Project>> {
    return pages('/api/v1/projects', projectSchema, signal);
  },

  async runs(signal?: AbortSignal): Promise<ListOf<Run>> {
    return pages('/api/v1/runs', runSchema, signal);
  },

  async summary(id: string, signal?: AbortSignal): Promise<Run> {
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/summary`, { signal });
    const run = await handleResponse(res, runSchema);
    if (run.id !== id) throw new ApiError(200, 'The run summary did not match the selected run.');
    return run;
  },

  async events(id: string, after?: string, signal?: AbortSignal): Promise<ListOf<RunEvent>> {
    const url = new URL(`/api/v1/runs/${encodeURIComponent(id)}/events`, window.location.origin);
    if (after) {
      url.searchParams.set('after', after);
    }
    const result = await pages(url.toString(), runEventSchema, signal);
    if (result.items.some((event) => event.runId !== id)) {
      throw new ApiError(200, 'Event history included an event outside the selected run.');
    }
    return { ...result, items: mergeEvents([], result.items) };
  },

  async experiments(id: string, signal?: AbortSignal): Promise<ListOf<Experiment>> {
    return pages(`/api/v1/runs/${encodeURIComponent(id)}/experiments`, experimentSchema, signal);
  },

  async incidents(id: string, signal?: AbortSignal): Promise<ListOf<Incident>> {
    return pages(`/api/v1/runs/${encodeURIComponent(id)}/incidents`, incidentSchema, signal);
  },

  async replay(id: string, incidentId: string, signal?: AbortSignal): Promise<Replay> {
    const res = await fetch(
      `/api/v1/runs/${encodeURIComponent(id)}/incidents/${encodeURIComponent(incidentId)}/replay`,
      { signal }
    );
    const replay = await handleResponse(res, replaySchema);
    if (
      replay.incidentId !== incidentId ||
      [...replay.original.frames, ...(replay.candidate?.frames ?? [])].some(
        (frame) => frame.runId !== id
      )
    ) {
      throw new ApiError(200, 'The recording did not match the selected run and incident.');
    }
    return replay;
  },

  async universes(id: string, signal?: AbortSignal): Promise<UniverseComparisonResponse> {
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/universes`, { signal });
    const response = await handleResponse(res, universeComparisonResponseSchema);
    if (response.comparison.runId !== id && response.comparison.sourceRunId !== id) {
      throw new ApiError(200, 'The universe comparison did not match the selected run.');
    }
    return response;
  },

  async candidates(id: string, signal?: AbortSignal): Promise<ListOf<Candidate>> {
    return pages(`/api/v1/runs/${encodeURIComponent(id)}/candidates`, candidateSchema, signal);
  },

  async repairHistory(id: string, signal?: AbortSignal): Promise<RepairHistory | null> {
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/repair-history`, { signal });
    if (res.status === 404) {
      await res.arrayBuffer();
      return null;
    }
    const history = await handleResponse(res, repairHistorySchema);
    if (history.runId !== id) {
      throw new ApiError(200, 'Repair history did not match the selected run.');
    }
    return history;
  },

  async supervisor(id: string, signal?: AbortSignal): Promise<Supervisor> {
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/supervisor`, { signal });
    const state = await handleResponse(res, supervisorSchema);
    if (state.runId !== id)
      throw new ApiError(200, 'Supervisor observation did not match the selected run.');
    return state;
  },

  async receipts(id: string, signal?: AbortSignal): Promise<ListOf<Receipt>> {
    const result = await pages(
      `/api/v1/runs/${encodeURIComponent(id)}/receipts`,
      receiptSchema,
      signal
    );
    if (result.items.some((receipt) => receipt.runId !== id))
      throw new ApiError(200, 'A receipt did not match the selected run.');
    return result;
  },

  async report(id: string, signal?: AbortSignal): Promise<Report> {
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/morning-report`, { signal });
    const report = await handleResponse(res, reportSchema);
    if (report.runId !== id || report.recoveryReceipts.some((receipt) => receipt.runId !== id)) {
      throw new ApiError(200, 'The report did not match the selected run.');
    }
    return report;
  },

  artifactUrl(id: string, artifactId: string): string {
    return `/api/v1/runs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(artifactId)}`;
  },

  async startRun(body: StartRequest, signal?: AbortSignal): Promise<Run> {
    const parsed = startRequest.parse(body);
    const res = await fetch('/api/v1/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed),
      signal,
    });
    return handleResponse(res, runSchema);
  },

  async blackout(
    id: string,
    action: 'interrupt' | 'restore',
    body: WorkerRequest,
    signal?: AbortSignal
  ): Promise<void> {
    const parsed = workerRequest.parse(body);
    const res = await fetch(`/api/v1/runs/${encodeURIComponent(id)}/blackout/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed),
      signal,
    });
    if (!res.ok) await handleResponse(res, z.unknown());
  },
};

export function subscribeEvents(
  runId: string,
  initialEventId: string | undefined,
  callbacks: {
    status?: (status: 'connecting' | 'open' | 'error' | 'closed') => void;
    onEvent: (event: RunEvent) => void;
  }
): () => void {
  let closed = false;
  let lastSequence = -1;
  const seenIds = new Set(initialEventId ? [initialEventId] : []);

  callbacks.status?.('connecting');
  const url = new URL(
    `/api/v1/runs/${encodeURIComponent(runId)}/events/stream`,
    window.location.origin
  );
  if (initialEventId) url.searchParams.set('after', initialEventId);
  const es = new EventSource(url.toString());

  es.onopen = () => {
    if (!closed) {
      callbacks.status?.('open');
    }
  };

  es.onerror = () => {
    if (closed) return;
    callbacks.status?.('error');
  };

  es.onmessage = (e) => {
    if (closed) return;
    try {
      const data = JSON.parse(e.data);
      const parsed = runEventSchema.safeParse(data);
      if (parsed.success) {
        const ev = parsed.data;
        if (ev.runId !== runId || seenIds.has(ev.id) || ev.sequence <= lastSequence) return;
        seenIds.add(ev.id);
        if (seenIds.size > 5000) {
          const oldest = seenIds.values().next().value;
          if (oldest !== undefined) seenIds.delete(oldest);
        }
        lastSequence = ev.sequence;
        callbacks.onEvent(ev);
      }
    } catch {
      callbacks.status?.('error');
    }
  };

  return () => {
    closed = true;
    es.close();
  };
}
