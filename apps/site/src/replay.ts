export const beats = [
  {
    title: 'Order requested',
    marker: 'before_payment_commit',
    detail: 'One checkout intent reaches the payment boundary.',
  },
  {
    title: 'Payment committed',
    marker: 'after_payment_commit',
    detail: 'The payment ledger commits before the order is written.',
  },
  {
    title: 'Process interrupted',
    marker: 'fixture_process_interrupted',
    detail: 'The recorder stops the owned fixture process at the selected boundary.',
  },
  {
    title: 'Application restarted',
    marker: 'after_restart',
    detail: 'The fixture opens the same databases and retries the checkout.',
  },
  {
    title: 'Outcome checked',
    marker: 'experiment_attempt_evaluated',
    detail: 'The verifier compares settled payment and order records.',
  },
] as const;

export const interruptionStep = 2;
export const finalStep = beats.length - 1;
export type ReplayState = { step: number; playing: boolean };
export const initialReplay: ReplayState = { step: 0, playing: false };
type ReplayAction = 'play' | 'pause' | 'tick' | 'interrupt' | 'restart';

export function replayReducer(state: ReplayState, action: ReplayAction): ReplayState {
  switch (action) {
    case 'play':
      return state.step === finalStep ? { step: 0, playing: true } : { ...state, playing: true };
    case 'pause':
      return { ...state, playing: false };
    case 'interrupt':
      return { step: interruptionStep, playing: false };
    case 'restart':
      return initialReplay;
    case 'tick': {
      if (!state.playing) return state;
      const step = Math.min(finalStep, state.step + 1);
      return { step, playing: step < finalStep };
    }
  }
}
