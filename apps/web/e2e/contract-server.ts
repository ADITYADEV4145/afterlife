import { createServer } from 'node:http';
import type { ZodType } from 'zod';
import * as schema from '../src/api/contract.ts';
import { sample } from '../src/sample.ts';

const jsonHeaders = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const health = { status: 'ok', localDemoEnabled: false };
const page = (items: unknown[]) => ({ items, nextCursor: null });
const run = { ...sample.run, mode: 'fixture_test' as const };
const routes = new Map<string, [ZodType, unknown]>();
const register = (path: string, contract: ZodType, payload: unknown) => {
  routes.set('/api/v1' + path, [contract, payload]);
};
register('/health', schema.healthSchema, health);
register('/projects', schema.listOf(schema.projectSchema), page([sample.project]));
register('/runs', schema.listOf(schema.runSchema), page([run]));
const base = '/runs/' + run.id;
register(base + '/summary', schema.runSchema, run);
register(base + '/events', schema.listOf(schema.runEventSchema), page(sample.events));
register(base + '/experiments', schema.listOf(schema.experimentSchema), page(sample.experiments));
register(base + '/incidents', schema.listOf(schema.incidentSchema), page(sample.incidents));
for (const replay of sample.replay) {
  register(base + '/incidents/' + replay.incidentId + '/replay', schema.replaySchema, replay);
}
register(base + '/candidates', schema.listOf(schema.candidateSchema), page(sample.candidates));
register(base + '/supervisor', schema.supervisorSchema, {
  enabled: false,
  status: 'unavailable',
  runId: run.id,
  workerId: null,
  operation: null,
  checkpoint: null,
  workflowId: null,
  completedOperations: [],
  artifactDigests: [],
});
register(base + '/receipts', schema.listOf(schema.receiptSchema), page(sample.receipts));
register(base + '/morning-report', schema.reportSchema, sample.report);
for (const [contract, payload] of routes.values()) contract.parse(payload);

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
    return;
  }
  if (url.pathname === '/ready') {
    response.writeHead(200).end();
    return;
  }
  if (url.pathname === '/api/v1' + base + '/events/stream') {
    const after = request.headers['last-event-id'] ?? url.searchParams.get('after');
    const index = sample.events.findIndex((item) => item.id === after);
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    response.write(': contract fixture stream\n\n');
    for (const item of sample.events.slice(index + 1)) {
      const event = schema.runEventSchema.parse(item);
      response.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    return;
  }
  const artifactPrefix = '/api/v1' + base + '/artifacts/';
  if (url.pathname.startsWith(artifactPrefix)) {
    const id = url.pathname.slice(artifactPrefix.length);
    if (Object.hasOwn(sample.artifacts, id)) {
      response
        .writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(sample.artifacts[id]);
      return;
    }
  }
  const route = routes.get(url.pathname);
  if (!route) {
    response.writeHead(404).end();
    return;
  }
  const [contract, payload] = route;
  response.writeHead(200, jsonHeaders).end(JSON.stringify(contract.parse(payload)));
}).listen(18787, '127.0.0.1');
