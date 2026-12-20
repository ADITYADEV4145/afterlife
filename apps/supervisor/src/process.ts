import { readFileSync } from 'node:fs';
import type { RunStatus } from '@afterlife/domain';
import type { CampaignWorkerRecord } from '@afterlife/storage';

export function readProcessStartTicks(pid: number): string | null {
  if (!Number.isSafeInteger(pid) || pid < 1 || process.platform !== 'linux') return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const commandEnd = stat.lastIndexOf(')');
    if (commandEnd < 0) return null;
    const fields = stat
      .slice(commandEnd + 1)
      .trim()
      .split(/\s+/);
    const startTicks = fields[19];
    return startTicks !== undefined && /^\d+$/.test(startTicks) ? startTicks : null;
  } catch {
    return null;
  }
}

export function canSignalRegisteredWorker(input: {
  readonly worker: CampaignWorkerRecord | null | undefined;
  readonly campaignId: string;
  readonly pid: number;
  readonly registeredStartTicks: string;
  readonly currentStartTicks: string | null;
  readonly runStatus: RunStatus | null;
}): boolean {
  const worker = input.worker;
  return (
    worker !== null &&
    worker !== undefined &&
    worker.campaignId === input.campaignId &&
    worker.pid === input.pid &&
    worker.endedAt === null &&
    worker.processStartTicks === input.registeredStartTicks &&
    input.currentStartTicks === input.registeredStartTicks &&
    input.runStatus !== null &&
    !['completed', 'failed', 'cancelled'].includes(input.runStatus)
  );
}
