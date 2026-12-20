import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { compareCodeUnits } from '@afterlife/domain';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { buildCampaignExport, listSignalableCampaignWorkers } from '@afterlife/supervisor';
import { readUniverseComparisonForRun } from '@afterlife/experiments';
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
  repairHistorySchema,
  reportSchema,
  reportPrivacySchema,
  voiceDurations,
  runEventSchema,
  runSchema,
  startRequestSchema,
  supervisorSchema,
  universeComparisonResponseSchema,
  workerRequestSchema,
} from '@afterlife/dashboard-contract';
import { DashboardData, record } from './projections.js';
import { DispatchOutbox } from './dispatch-outbox.js';
import { DispatchShares, shareOwner, shareOwnerCookie } from './dispatch-shares.js';
import { elevenLabsProvider } from './dispatch-voice.js';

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
  const payload = await rawBody(request, 8192);
  return parseJson(payload);
}

async function rawBody(request: IncomingMessage, maxBytes: number) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > maxBytes) {
      request.resume();
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function parseJson(payload: Buffer) {
  try {
    return JSON.parse(payload.toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export function createDashboardApi(dbPath: string, artifactsRoot: string, env = process.env) {
  const store = new AfterlifeStore(dbPath);
  const artifactStore = new RunArtifactStore(store, artifactsRoot);
  const data = new DashboardData(store, artifactStore);
  const outbox = new DispatchOutbox(dbPath);
  const shares = new DispatchShares(dbPath);
  const voice = elevenLabsProvider(env);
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
  server.on('close', () => {
    outbox.close();
    shares.close();
    store.close();
  });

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
        found(store.listCampaignEvidence(id), 'Campaign not found');
        const activeWorkers = listSignalableCampaignWorkers(store, id);
        const actualIds = activeWorkers.map((worker) => worker.id).sort(compareCodeUnits);
        const expectedIds = [...input.data.expectedWorkerIds].sort(compareCodeUnits);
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
          expectedWorkerIds: expectedIds,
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
      if (route.length === 3 && collection === 'kill-preview') {
        found(store.listCampaignEvidence(id), 'Campaign not found');
        const activeWorkers = listSignalableCampaignWorkers(store, id);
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
    if (resource === 'dispatch' && id === 'voice' && route.length === 2) {
      if (method === 'GET')
        return json(response, { provider: 'ElevenLabs', status: voice.readiness });
      if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
      const { runId, visibility, seconds } = record(await body(request, host));
      const privacy = reportPrivacySchema.safeParse(visibility);
      const length = voiceDurations.find((entry) => entry === seconds);
      if (typeof runId !== 'string' || !privacy.success || !length)
        throw new HttpError(400, 'Invalid voice settings');
      if (!voice.synthesize) throw new HttpError(503, 'Cloud voice is not configured');
      const report = found(data.report(found(store.getRun(runId)))?.handover);
      const output = await voice.synthesize(report, privacy.data, length).catch(() => null);
      if (!output) throw new HttpError(502, 'Cloud voice unavailable; use device speech');
      return json(response, {
        transcript: output.transcript,
        cached: output.cached,
        audio: Buffer.from(output.audio).toString('base64'),
      });
    }
    if (resource === 'dispatch' && id === 'shares') {
      response.setHeader('Referrer-Policy', 'no-referrer');
      const owner = shareOwner(request.headers.cookie);
      if (method === 'GET' && route.length === 2) {
        const records = shares.list(owner, Date.now());
        const items = records.map(({ id, visibility, expires }) => ({
          id,
          visibility,
          expiresAt: new Date(expires).toISOString(),
        }));
        return json(response, { items });
      }
      if (method === 'POST' && route.length === 2) {
        const { runId, visibility, hours } = record(await body(request, host));
        const privacy = reportPrivacySchema.safeParse(visibility);
        if (
          typeof runId !== 'string' ||
          !privacy.success ||
          typeof hours !== 'number' ||
          !Number.isInteger(hours) ||
          hours < 1 ||
          hours > 168
        )
          throw new HttpError(400, 'Invalid share settings');
        const report = found(data.report(found(store.getRun(runId)))?.handover);
        const result = shares.create(report, privacy.data, hours * 3_600_000, owner, Date.now());
        response.setHeader(
          'Set-Cookie',
          `${shareOwnerCookie}=${result.owner}; Path=/api/v1/dispatch/shares; HttpOnly; SameSite=Strict; Max-Age=604800`
        );
        return json(
          response,
          {
            id: result.id,
            path: `/api/v1/dispatch/shares/${result.token}`,
            expiresAt: new Date(result.expires).toISOString(),
          },
          201
        );
      }
      if (method === 'GET' && route.length === 3 && collection) {
        const shared = found(shares.read(collection, owner, Date.now()));
        response.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        });
        return response.end(
          `${shared.visibility} · Expires ${new Date(Number(shared.expires)).toISOString()}\n\n${shared.report}\n`
        );
      }
      if (method === 'POST' && route.length === 4 && collection && itemId === 'revoke') {
        await body(request, host);
        if (!shares.revoke(collection, owner)) throw new HttpError(404, 'Not found');
        response.writeHead(204);
        return response.end();
      }
      if (
        method === 'POST' &&
        route.length === 5 &&
        collection === 'manage' &&
        itemId &&
        action === 'revoke'
      ) {
        await body(request, host);
        if (!shares.revokeById(itemId, owner, Date.now())) throw new HttpError(404, 'Not found');
        response.writeHead(204);
        return response.end();
      }
      throw new HttpError(404, 'Not found');
    }
    if (resource === 'dispatch' && id === 'whatsapp-webhook' && route.length === 2) {
      const secret = env.AFTERLIFE_DISPATCH_WHATSAPP_APP_SECRET;
      if (!secret) throw new HttpError(404, 'Not found');
      if (method === 'GET') {
        const challenge = url.searchParams.get('hub.challenge');
        const token = env.AFTERLIFE_DISPATCH_WHATSAPP_VERIFY_TOKEN;
        const presented = Buffer.from(url.searchParams.get('hub.verify_token') ?? '');
        if (
          !token ||
          presented.length !== Buffer.byteLength(token) ||
          !timingSafeEqual(presented, Buffer.from(token)) ||
          url.searchParams.get('hub.mode') !== 'subscribe' ||
          !challenge ||
          !/^\d{1,100}$/.test(challenge)
        )
          throw new HttpError(403, 'Invalid verification request');
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return response.end(challenge);
      }
      if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
      const signature = request.headers['x-hub-signature-256'];
      if (typeof signature !== 'string' || !/^sha256=[0-9a-f]{64}$/.test(signature))
        throw new HttpError(403, 'Invalid callback signature');
      const payload = await rawBody(request, 128 * 1024);
      const expected = createHmac('sha256', secret).update(payload).digest();
      if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex')))
        throw new HttpError(403, 'Invalid callback signature');
      const notice = record(parseJson(payload));
      const items = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
      if (notice.object === 'whatsapp_business_account')
        for (const entry of items(notice.entry))
          for (const change of items(entry.changes)) {
            if (change.field !== 'messages') continue;
            for (const status of items(record(change.value).statuses)) {
              if (
                typeof status.id !== 'string' ||
                !status.id ||
                status.id.length > 512 ||
                typeof status.status !== 'string'
              )
                continue;
              const key = status.biz_opaque_callback_data;
              outbox.whatsappStatus(
                status.id,
                typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? key : undefined,
                status.status,
                Date.now()
              );
            }
          }
      return json(response, { received: true });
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
      if (collection === 'repair-history')
        return json(
          response,
          repairHistorySchema.parse(
            found(data.repairHistory(run.id), 'Repair history not available')
          )
        );
      if (collection === 'universes')
        return json(
          response,
          universeComparisonResponseSchema.parse(
            found(
              readUniverseComparisonForRun(store, artifactStore, run.id),
              'Universe comparison not available'
            )
          )
        );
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
