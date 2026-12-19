import { createHash } from 'node:crypto';
import { compareCodeUnits } from '@afterlife/domain';

function canonicalValue(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Canonical JSON cannot contain a non-finite number.');
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (typeof value !== 'object') {
    throw new Error('Canonical JSON supports only JSON values.');
  }

  const record = value as Record<string, unknown>;
  const canonical: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort(compareCodeUnits)) {
    if (record[key] === undefined) {
      throw new Error('Canonical JSON cannot contain undefined values.');
    }
    canonical[key] = canonicalValue(record[key]);
  }
  return canonical;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

export function digestJson(value: unknown): string {
  return sha256(canonicalJson(value));
}
