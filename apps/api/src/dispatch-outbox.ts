import { DatabaseSync } from 'node:sqlite';
import type { DispatchChannel, Handover, ReportPrivacy } from '@afterlife/dashboard-contract';
import type { Attempt, DispatchProvider } from './dispatch-provider.js';

export type DeliveryPurpose =
  | 'completion'
  | 'morning'
  | 'critical_incident'
  | 'recovery_failure'
  | 'repair_review'
  | 'weekly'
  | 'test';
type Scope = {
  destinationId: string;
  channel: DispatchChannel;
  purpose: DeliveryPurpose;
};
export interface DeliveryWindow {
  timezone: string;
  notBefore?: string;
  quietHours?: { start: string; end: string };
}

export function deliveryWindowOpen(
  now: number,
  { timezone, notBefore, quietHours }: DeliveryWindow
) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const local =
    parts.find((part) => part.type === 'hour')?.value +
    ':' +
    parts.find((part) => part.type === 'minute')?.value;
  if (
    [notBefore, quietHours?.start, quietHours?.end].some(
      (time) => time !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
    )
  ) {
    throw new Error('Invalid delivery window');
  }
  if (notBefore && local < notBefore) return false;
  if (!quietHours || quietHours.start === quietHours.end) return true;
  const { start, end } = quietHours;
  return !(start < end ? local >= start && local < end : local >= start || local < end);
}

interface DeliveryRow {
  state: 'QUEUED' | 'SENDING' | 'ACCEPTED' | 'DELIVERED' | 'FAILED' | 'UNKNOWN';
  attempts: number;
  availableAt: number;
  updatedAt: number;
  body: string;
  code: string | null;
  receipt: string | null;
}

export class DispatchOutbox {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS dispatch_outbox (
        id TEXT PRIMARY KEY, destination TEXT NOT NULL, channel TEXT NOT NULL,
        state TEXT NOT NULL, attempts INTEGER NOT NULL, availableAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL, body TEXT NOT NULL, code TEXT, receipt TEXT
      );`);
  }

  close() {
    this.db.close();
  }

  enqueue(
    report: Handover,
    scope: Scope,
    provider: DispatchProvider,
    privacy: ReportPrivacy,
    now: number
  ) {
    if (report.source !== 'LIVE')
      throw new Error('Only live-source reports can enter the external delivery outbox');
    if (provider.channel !== scope.channel || !provider.capabilities.sends)
      throw new Error('Delivery channel is not configured');
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(scope.destinationId))
      throw new Error('An opaque destination identifier is required');
    const id = JSON.stringify([
      report.id,
      scope.destinationId,
      scope.channel,
      report.version,
      scope.purpose,
    ]);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO dispatch_outbox
      (id, destination, channel, state, attempts, availableAt, updatedAt, body)
      VALUES (?, ?, ?, 'QUEUED', 0, ?, ?, ?)`
      )
      .run(id, scope.destinationId, scope.channel, now, now, provider.preview(report, privacy));
    return id;
  }

  status(id: string) {
    const entry = this.db
      .prepare(
        'SELECT state, attempts, availableAt, updatedAt, code, receipt FROM dispatch_outbox WHERE id = ?'
      )
      .get(id);
    return entry as Omit<DeliveryRow, 'body'> | undefined;
  }

  private save(id: string, entry: DeliveryRow, result: Attempt, now: number) {
    const backoff = result.state === 'FAILED' ? result.retryAfterMs : undefined;
    const retry = backoff !== undefined && entry.attempts < 3;
    const availableAt = retry ? now + Math.max(backoff, 1000 * 2 ** entry.attempts) : now;
    this.db
      .prepare(
        `UPDATE dispatch_outbox SET state = ?, availableAt = ?, updatedAt = ?, code = ?, receipt = ?
      WHERE id = ? AND state = ? AND attempts = ? AND updatedAt = ?`
      )
      .run(
        retry ? 'QUEUED' : result.state,
        availableAt,
        now,
        'code' in result ? result.code : null,
        'receipt' in result ? (result.receipt ?? null) : null,
        id,
        entry.state,
        entry.attempts,
        entry.updatedAt
      );
  }

  async process(
    id: string,
    destinationId: string,
    provider: DispatchProvider,
    window: DeliveryWindow,
    authorized: boolean,
    now = Date.now()
  ) {
    if (!authorized) return this.status(id);
    const entry = this.db
      .prepare('SELECT * FROM dispatch_outbox WHERE id = ? AND destination = ? AND channel = ?')
      .get(id, destinationId, provider.channel) as unknown as DeliveryRow | undefined;
    if (!entry) return undefined;
    if (
      entry.state === 'UNKNOWN' ||
      (entry.state === 'SENDING' && now >= entry.updatedAt + 60_000)
    ) {
      const result = provider.capabilities.reconciles
        ? await provider.reconcile().catch(() => null)
        : null;
      this.save(id, entry, result ?? { state: 'UNKNOWN', code: 'RECONCILIATION_REQUIRED' }, now);
      return this.status(id);
    }
    if (
      entry.state !== 'QUEUED' ||
      entry.availableAt > now ||
      !provider.capabilities.sends ||
      !deliveryWindowOpen(now, window)
    )
      return this.status(id);
    const claimed = this.db
      .prepare(
        `UPDATE dispatch_outbox SET state = 'SENDING', updatedAt = ?, attempts = attempts + 1
      WHERE id = ? AND state = 'QUEUED' AND attempts = ? AND updatedAt = ?`
      )
      .run(now, id, entry.attempts, entry.updatedAt);
    if (claimed.changes === 1) {
      const result = await provider.deliver(entry.body).catch((): Attempt => ({
        state: 'UNKNOWN',
        code: 'TRANSPORT_OUTCOME_UNKNOWN',
      }));
      this.save(
        id,
        { ...entry, state: 'SENDING', attempts: entry.attempts + 1, updatedAt: now },
        result,
        now
      );
    }
    return this.status(id);
  }
}
