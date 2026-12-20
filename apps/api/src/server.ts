import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import {
  buildCampaignExport,
  canSignalRegisteredWorker,
  readProcessStartTicks,
} from '@afterlife/supervisor';
import {
  campaignCommandRequestSchema,
  campaignCommandResponseSchema,
  campaignExportSchema,
  campaignKillPreviewSchema,
  candidateQualitySchema,
  candidateSchema,
  experimentSchema,
  healthSchema,
  incidentSchema,
  listOf,
  projectSchema,
  receiptSchema,
  replaySchema,
  reportSchema,
  runEventSchema,
  runSchema,
  startRequestSchema,
  supervisorSchema,
  workerRequestSchema,
} from '@afterlife/dashboard-contract';
import { DashboardData, record } from './projections.js';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function found<T>(value: T | null | undefined, message = 'Not found'): T {
  if (value == null) throw new HttpError(404, message);
  return value;
}

function page<T extends { id: string }>(items: T[], cursor: string | null) {
  const position = cursor === null ? -1 : items.findIndex((entry) => entry.id === cursor);
  if (cursor !== null && position === -1) throw new HttpError(400, 'Cursor not found in this list');
  const entries = items.slice(position + 1, position + 251);
  return {
    items: entries,
    nextCursor: items.length > position + 251 ? (entries.at(-1)?.id ?? null) : null,
  };
}

async function body(request: IncomingMessage, host: string) {
  if (request.headers.origin !== `http://${host}`)
    throw new HttpError(403, 'Same-origin POST required');
  if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new HttpError(415, 'JSON required');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > 8192) {
      request.resume();
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export function createDashboardApi(dbPath: string, artifactsRoot: string) {
  const store = new AfterlifeStore(dbPath);
  const data = new DashboardData(store, new RunArtifactStore(store, artifactsRoot));
  const streams = new Set<ServerResponse>();
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    void dispatch(request, response).catch((error: unknown) => {
      if (response.headersSent) {
        response.end();
        return;
      }
      if (error instanceof HttpError) json(response, { message: error.message }, error.status);
      else {
        console.error(
          'Dashboard API could not read or validate persisted data:',
          error instanceof Error ? error.name : 'Unknown error'
        );
        json(response, { message: 'Persisted data could not be read or validated' }, 500);
      }
    });
  });
  server.on('close', () => store.close());

  async function dispatch(request: IncomingMessage, response: ServerResponse) {
    const host = request.headers.host ?? '';
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(host)) {
      throw new HttpError(403, 'Loopback Host required');
    }
    const url = new URL(request.url ?? '/', `http://${host}`);
    const segments = url.pathname.split('/').slice(1);
    if (segments[0] !== 'api' || segments[1] !== 'v1') throw new HttpError(404, 'Not found');
    let route: string[];
    try {
      route = segments.slice(2).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'Invalid route encoding');
    }
    const [resource, id, collection, itemId, action] = route;
    const method = request.method;
    const cursor = url.searchParams.get('cursor');
    if (resource === 'campaigns') {
      if (process.env.AFTERLIFE_LOCAL_DEMO !== 'true') {
        throw new HttpError(503, 'Campaign routes require AFTERLIFE_LOCAL_DEMO=true');
      }
      if (method === 'POST' && route.length === 3 && id && collection === 'commands') {
        const input = campaignCommandRequestSchema.safeParse(await body(request, host));
        if (!input.success) throw new HttpError(400, 'Invalid campaign command');
        if (input.data.confirmCampaignId !== id) {
          throw new HttpError(409, 'Campaign confirmation does not match the route');
        }
        const campaign = found(store.getSupervisedCampaign(id), 'Campaign not found');
        const evidence = found(store.listCampaignEvidence(id), 'Campaign not found');
        const activeWorkers = evidence.workers.filter((worker) => {
          if (worker.endedAt !== null) return false;
          const run = store.getRun(worker.runId);
          return (
            run !== null &&
            !['completed', 'failed', 'cancelled'].includes(run.status) &&
            canSignalRegisteredWorker({
              worker,
              campaignId: id,
              pid: worker.pid,
              registeredStartTicks: worker.processStartTicks,
              currentStartTicks: readProcessStartTicks(worker.pid),
              runStatus: run.status,
            })
          );
        });
        const actualIds = activeWorkers.map((worker) => worker.id).sort();
        const expectedIds = [...input.data.expectedWorkerIds].sort();
        if (
          actualIds.length !== expectedIds.length ||
          actualIds.some((workerId, index) => workerId !== expectedIds[index])
        ) {
          throw new HttpError(409, 'Active worker set changed; refresh the kill preview');
        }
        const command = store.enqueueCampaignCommand({
          campaignId: id,
          ownerId: campaign.supervisorOwnerId,
          fencingToken: campaign.supervisorFencingToken,
          command: input.data.command,
          requestedBy: 'local-dashboard',
        });
        return json(response, campaignCommandResponseSchema.parse(command), 202);
      }
      if (method !== 'GET') throw new HttpError(405, 'Method not allowed');
      if (route.length === 1) {
        return json(
          response,
          campaignExportSchema
            .array()
            .parse(
              store
                .listSupervisedCampaigns()
                .map((campaign) => buildCampaignExport(store, artifactsRoot, campaign.id))
            )
        );
      }
      if (!id) throw new HttpError(404, 'Not found');
      const evidence = found(store.listCampaignEvidence(id), 'Campaign not found');
      if (route.length === 3 && collection === 'kill-preview') {
        const activeWorkers = evidence.workers.filter((worker) => {
          if (worker.endedAt !== null) return false;
          const run = store.getRun(worker.runId);
          return (
            run !== null &&
            !['completed', 'failed', 'cancelled'].includes(run.status) &&
            canSignalRegisteredWorker({
              worker,
              campaignId: id,
              pid: worker.pid,
              registeredStartTicks: worker.processStartTicks,
              currentStartTicks: readProcessStartTicks(worker.pid),
              runStatus: run.status,
            })
          );
        });
        return json(
          response,
          campaignKillPreviewSchema.parse(
            activeWorkers.map((worker) => ({
              id: worker.id,
              role: worker.role,
              pid: worker.pid,
              runId: worker.runId,
              phase: worker.phase,
            }))
          )
        );
      }
      if (route.length === 2) {
        return json(
          response,
          campaignExportSchema.parse(buildCampaignExport(store, artifactsRoot, id))
        );
      }
      throw new HttpError(404, 'Not found');
    }
    if (method === 'POST' && resource === 'runs') {
      if (route.length === 1) {
        const input = startRequestSchema.safeParse(await body(request, host));
        if (!input.success) throw new HttpError(400, 'Invalid run request');
        found(store.getProject(input.data.projectId), 'Project not found');
        throw new HttpError(
          503,
          'API run creation is unavailable: no approved launch configuration. Use the CLI.'
        );
      }
      if (
        route.length === 4 &&
        id &&
        collection === 'blackout' &&
        (itemId === 'interrupt' || itemId === 'restore')
      ) {
        const input = workerRequestSchema.safeParse(await body(request, host));
        if (!input.success) throw new HttpError(400, 'Invalid worker request');
        found(store.getRun(id), 'Run not found');
        throw new HttpError(503, 'Blackout commands require an enabled local worker supervisor');
      }
    }
    if (method !== 'GET') throw new HttpError(405, 'Method not allowed');
    if (route.length === 1) {
      if (resource === 'health')
        return json(
          response,
          healthSchema.parse({
            status: 'ok',
            localDemoEnabled: process.env.AFTERLIFE_LOCAL_DEMO === 'true',
            runCreationEnabled: false,
          })
        );
      if (resource === 'projects')
        return json(
          response,
          listOf(projectSchema).parse(
            page(
              store.listProjects().map((project) => found(data.project(project.id))),
              cursor
            )
          )
        );
      if (resource === 'runs')
        return json(
          response,
          listOf(runSchema).parse(
            page(
              store.listRuns().map((run) => data.run(run)),
              cursor
            )
          )
        );
    }
    if (resource !== 'runs' || !id) throw new HttpError(404, 'Not found');
    const run = found(store.getRun(id), 'Run not found');
    const after = url.searchParams.get('after');
    if (
      collection === 'events' &&
      (route.length === 3 || (route.length === 4 && itemId === 'stream'))
    ) {
      const isStream = itemId === 'stream';
      const header = request.headers['last-event-id'];
      const anchor = (isStream && typeof header === 'string' ? header : undefined) || after;
      const offset = anchor ? store.getRunEvent(anchor) : null;
      if (anchor && offset?.runId !== run.id)
        throw new HttpError(400, 'Event cursor not found in this run');
      const sequence = offset?.sequenceNumber ?? -1;
      if (isStream) return stream(response, run.id, sequence);
      return json(
        response,
        listOf(runEventSchema).parse(
          page(
            data.events(run).filter((event) => event.sequence > sequence),
            cursor
          )
        )
      );
    }
    if (route.length === 3) {
      if (collection === 'summary') return json(response, runSchema.parse(data.run(run)));
      if (collection === 'experiments')
        return json(response, listOf(experimentSchema).parse(page(data.experiments(run), cursor)));
      if (collection === 'incidents')
        return json(response, listOf(incidentSchema).parse(page(data.incidents(run), cursor)));
      if (collection === 'candidates')
        return json(response, listOf(candidateSchema).parse(page(data.candidates(run), cursor)));
      if (collection === 'supervisor')
        return json(response, supervisorSchema.parse(data.supervisor(run)));
      if (collection === 'receipts')
        return json(response, listOf(receiptSchema).parse(page(data.receipts(run), cursor)));
      if (collection === 'morning-report')
        return json(
          response,
          reportSchema.parse(found(data.report(run), 'No completed run evidence for a report'))
        );
    }
    if (itemId && (route.length === 4 || route.length === 5)) {
      if (collection === 'experiments' && route.length === 4) {
        return json(
          response,
          experimentSchema.parse(found(data.experiments(run).find((entry) => entry.id === itemId)))
        );
      }
      if (collection === 'incidents') {
        const group = found(data.groups(run).find((entry) => entry.fingerprint === itemId));
        if (route.length === 4)
          return json(response, incidentSchema.parse(data.incident(run, group)));
        if (action === 'replay')
          return json(
            response,
            replaySchema.parse(found(data.replay(run, group), 'Recorded replay not available'))
          );
      }
      if (collection === 'candidates') {
        const candidate = found(data.candidates(run).find((entry) => entry.id === itemId));
        if (route.length === 4) return json(response, candidateSchema.parse(candidate));
        if (action === 'quality')
          return json(
            response,
            candidateQualitySchema.parse({
              candidateId: candidate.id,
              sonar: candidate.sonar,
              vortex: candidate.vortex ?? null,
            })
          );
      }
      if (collection === 'artifacts' && route.length === 4) {
        const artifact = store.getArtifact(itemId);
        if (artifact?.runId !== run.id) throw new HttpError(404, 'Artifact not found for this run');
        if (artifact.sizeBytes > 10_000_000)
          throw new HttpError(413, 'Artifact exceeds the download limit');
        let bytes: Buffer;
        try {
          bytes = data.artifacts.read(run.id, itemId);
        } catch {
          throw new HttpError(404, 'Artifact unavailable or failed integrity validation');
        }
        let name = artifact.name;
        if (
          url.searchParams.get('format') === 'diff' &&
          name.startsWith('repair-candidate-patch-')
        ) {
          const patch = record(JSON.parse(bytes.toString('utf8'))).patch;
          if (typeof patch !== 'string') throw new HttpError(404, 'Recorded diff unavailable');
          bytes = Buffer.from(patch);
          name += '.diff';
        }
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': bytes.length,
          'Content-Disposition': `attachment; filename="${name.replace(/[^a-zA-Z0-9_.-]/g, '_')}"`,
        });
        return response.end(bytes);
      }
    }
    throw new HttpError(404, 'Not found');
  }

  function stream(response: ServerResponse, runId: string, after: number) {
    if (streams.size >= 32) throw new HttpError(503, 'Too many event streams');
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    });
    response.write(': connected\n\n');
    streams.add(response);
    let sequence = after;
    let heartbeat = 0;
    const publish = () => {
      try {
        for (const persisted of store.listRunEvents(runId)) {
          if (persisted.sequenceNumber <= sequence) continue;
          const event = runEventSchema.parse(data.event(persisted));
          if (/[\r\n]/.test(event.id)) throw new Error('Invalid event ID');
          sequence = event.sequence;
          if (!response.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`)) {
            response.end();
            return;
          }
        }
        if (++heartbeat % 20 === 0) response.write(': keepalive\n\n');
      } catch {
        response.end();
      }
    };
    const timer = setInterval(publish, 750);
    response.on('close', () => {
      clearInterval(timer);
      streams.delete(response);
    });
    publish();
  }

  return {
    server,
    close: () => {
      for (const stream of streams) stream.end();
      return new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}
