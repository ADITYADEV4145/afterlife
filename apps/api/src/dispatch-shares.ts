import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { handoverText, type Handover, type ReportPrivacy } from '@afterlife/dashboard-contract';

export const shareOwnerCookie = 'afterlife_dispatch_owner';
const format = /^[A-Za-z0-9_-]{43}$/;
const managementFormat = /^[a-f0-9]{32}$/;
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
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS dispatch_shares (
        token TEXT PRIMARY KEY, owner TEXT NOT NULL, visibility TEXT NOT NULL,
        report TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dispatch_share_management (
        id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE REFERENCES dispatch_shares(token) ON DELETE CASCADE
      );
      INSERT OR IGNORE INTO dispatch_share_management
        SELECT lower(hex(randomblob(16))), token FROM dispatch_shares;`);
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
    const id = randomBytes(16).toString('hex');
    const expires = now + ttlMs;
    this.db.prepare('DELETE FROM dispatch_shares WHERE expires <= ?').run(now);
    const digest = hash(token);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO dispatch_shares VALUES (?, ?, ?, ?, ?)')
        .run(digest, hash(session), privacy, handoverText(report, privacy), expires);
      this.db.prepare('INSERT INTO dispatch_share_management VALUES (?, ?)').run(id, digest);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { id, token, owner: session, expires };
  }

  list(owner: string | undefined, now: number) {
    if (!owner) return [];
    return this.db
      .prepare(
        `SELECT m.id, s.visibility, s.expires
      FROM dispatch_share_management m JOIN dispatch_shares s ON s.token = m.token
      WHERE s.owner = ? AND s.expires > ? ORDER BY s.expires, m.id`
      )
      .all(hash(owner), now) as { id: string; visibility: ReportPrivacy; expires: number }[];
  }

  revokeById(id: string, owner: string | undefined, now: number) {
    if (!owner || !managementFormat.test(id)) return false;
    return (
      this.db
        .prepare(
          `DELETE FROM dispatch_shares WHERE owner = ? AND expires > ?
      AND token = (SELECT token FROM dispatch_share_management WHERE id = ?)`
        )
        .run(hash(owner), now, id).changes === 1
    );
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
