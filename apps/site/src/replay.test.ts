import { describe, expect, it } from 'vitest';
import evidence from './checkout-evidence.json';
import { beats, finalStep, initialReplay, interruptionStep, replayReducer } from './replay';

describe('recorded checkout replay', () => {
  it('pauses, resumes at the interruption, stops at the outcome, and resets', () => {
    const jumped = replayReducer(replayReducer(initialReplay, 'play'), 'interrupt');
    expect(jumped).toEqual({ step: interruptionStep, playing: false });
    expect(replayReducer(jumped, 'tick')).toBe(jumped);
    const running = replayReducer(jumped, 'play');
    const resumed = replayReducer(running, 'tick');
    expect(replayReducer(resumed, 'pause')).toEqual({ step: 3, playing: false });
    const end = replayReducer(resumed, 'tick');
    expect(end).toEqual({ step: finalStep, playing: false });
    expect(replayReducer(end, 'play')).toEqual({ step: 0, playing: true });
    expect(replayReducer(end, 'restart')).toBe(initialReplay);
  });

  it('maps playback beats to ordered events from both attempts and shows actual settled counts', () => {
    for (const recording of [evidence.original, evidence.candidate]) {
      const sequences = beats.map(
        ({ marker }) =>
          recording.events.find((event) =>
            [event.type, event.boundary, event.snapshot].includes(marker)
          )?.sequence
      );
      expect(
        sequences.every(
          (event, index) => event !== undefined && (index === 0 || event > sequences[index - 1]!)
        )
      ).toBe(true);
      expect(recording.events.at(-1)?.outcome).toBe(recording.outcome);
    }
    expect(evidence.original.snapshots.at(-1)).toMatchObject({
      intents: 1,
      successfulPayments: 2,
      orders: 1,
    });
    expect(evidence.candidate.snapshots.at(-1)).toMatchObject({
      intents: 1,
      successfulPayments: 1,
      orders: 1,
    });
  });
});
