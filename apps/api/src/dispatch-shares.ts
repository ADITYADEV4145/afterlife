import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { handoverText, type Handover, type ReportPrivacy } from '@afterlife/dashboard-contract';

export const shareOwnerCookie = 'afterlife_dispatch_owner';
const format = /^[A-Za-z0-9_-]{43}$/;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const issue = () => randomBytes(32).toString('base64url');

export function shareOwner(cookie?: string) {
  const value = cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(shareOwnerCookie + '='))
    ?.slice(shareOwnerCookie.length + 1);
  return value && format.test(value) ? value : undefined;
}

export class DispatchShares {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS dispatch_shares (
        token TEXT PRIMARY KEY, owner TEXT NOT NULL, visibility TEXT NOT NULL,
        report TEXT NOT NULL, expires INTEGER NOT NULL
      );`);
  }

  close() {
    this.db.close();
  }

  create(
    report: Handover,
    privacy: ReportPrivacy,
    ttlMs: number,
    owner: string | undefined,
    now: number
  ) {
    const session = owner ?? issue();
    const token = issue();
    const expires = now + ttlMs;
    this.db.prepare('DELETE FROM dispatch_shares WHERE expires <= ?').run(now);
    this.db
      .prepare('INSERT INTO dispatch_shares VALUES (?, ?, ?, ?, ?)')
      .run(hash(token), hash(session), privacy, handoverText(report, privacy), expires);
    return { token, owner: session, expires };
  }

  read(token: string, owner: string | undefined, now: number) {
    if (!format.test(token)) return undefined;
    return this.db
      .prepare(
        `SELECT visibility, report, expires FROM dispatch_shares
      WHERE token = ? AND expires > ? AND (visibility <> 'PRIVATE' OR owner = ?)`
      )
      .get(hash(token), now, owner ? hash(owner) : null);
  }

  revoke(token: string, owner: string | undefined) {
    if (!owner || !format.test(token)) return false;
    return (
      this.db
        .prepare('DELETE FROM dispatch_shares WHERE token = ? AND owner = ?')
        .run(hash(token), hash(owner)).changes === 1
    );
  }
}
