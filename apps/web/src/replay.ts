import type { BusinessState } from './api/contract';

export interface ReplayFrame {
  id: string;
  sequence: number;
  kind: string;
  boundary?: string | null;
  operationId?: string | null;
  state?: Partial<BusinessState> | null;
}

const initialState: BusinessState = {
  paymentLedger: null,
  orderCount: null,
  inventory: null,
  confirmationCount: null,
  applicationState: null,
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object' && value !== null) {
    return (
      '{' +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

export function normalizeAndDedupFrames<T extends ReplayFrame>(frames: readonly T[]): T[] {
  const seen = new Map<string, T>();
  const sequences = new Set<number>();
  for (const frame of frames) {
    if (!frame.id || !Number.isSafeInteger(frame.sequence) || frame.sequence < 0) {
      throw new Error('The recording contains an invalid frame identity.');
    }
    const previous = seen.get(frame.id);
    if (previous) {
      if (canonical(previous) !== canonical(frame))
        throw new Error('Conflicting recorded frame ID.');
      continue;
    }
    if (sequences.has(frame.sequence)) throw new Error('Conflicting recorded sequence.');
    seen.set(frame.id, frame);
    sequences.add(frame.sequence);
  }
  return [...seen.values()].sort((a, b) => a.sequence - b.sequence);
}

export function reconstructState(frames: readonly ReplayFrame[], targetId?: string): BusinessState {
  const ordered = normalizeAndDedupFrames(frames);
  if (targetId && !ordered.some((frame) => frame.id === targetId)) {
    throw new Error('The selected event is not in the recording.');
  }
  let state = { ...initialState };
  for (const frame of ordered) {
    if (frame.state) {
      const update = frame.state;
      state = {
        paymentLedger:
          update.paymentLedger === undefined ? state.paymentLedger : update.paymentLedger,
        orderCount: update.orderCount === undefined ? state.orderCount : update.orderCount,
        inventory: update.inventory === undefined ? state.inventory : update.inventory,
        confirmationCount:
          update.confirmationCount === undefined
            ? state.confirmationCount
            : update.confirmationCount,
        applicationState:
          update.applicationState === undefined ? state.applicationState : update.applicationState,
      };
    }
    if (frame.id === targetId) break;
  }
  return state;
}

export function findAlignedFrame<T extends ReplayFrame>(
  frame: ReplayFrame,
  candidates: readonly T[]
): T | undefined {
  const match = (matches: T[]) =>
    matches.find((item) => item.kind === frame.kind) ??
    (matches.length === 1 ? matches[0] : undefined);
  return (
    (frame.operationId
      ? match(candidates.filter((item) => item.operationId === frame.operationId))
      : undefined) ??
    (frame.boundary
      ? match(candidates.filter((item) => item.boundary === frame.boundary))
      : undefined)
  );
}

export function changedFields(
  before: BusinessState,
  after: BusinessState
): (keyof BusinessState)[] {
  return (Object.keys(initialState) as (keyof BusinessState)[]).filter(
    (key) => canonical(before[key]) !== canonical(after[key])
  );
}
