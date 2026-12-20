import { describe, expect, it } from 'vitest';
import {
  fitStage,
  stageAtProgress,
  stageHeight,
  storyFrame,
  storyStops,
} from './components/ui/night-shift-motion';

describe('night shift motion', () => {
  it('selects the matching navigation pill at each stop and when crossing between stages', () => {
    expect(Object.values(storyStops).map(stageAtProgress)).toEqual([
      'replay',
      'replay',
      'agents',
      'repair',
      'morning',
    ]);
    expect([0.37, 0.38, 0.73, 0.74, 0.95, 0.96].map(stageAtProgress)).toEqual([
      'replay',
      'agents',
      'agents',
      'repair',
      'repair',
      'morning',
    ]);
  });

  it('fits the design stage to the limiting axis and centers it on tall screens', () => {
    expect(fitStage(1440, 900)).toEqual({
      zoom: 900 / stageHeight,
      viewport: stageHeight,
      inset: 0,
    });
    expect(fitStage(1440, 1200)).toEqual({ zoom: 1, viewport: 1200, inset: 82 });
  });

  it('reveals the intro in order, then lifts the replay and folds the hero', () => {
    expect(storyFrame(0, 0).hero.height).toBe('0px');
    const midway = storyFrame(1.4, 0);
    expect(midway.headline[0].opacity).toBeGreaterThan(midway.headline[1].opacity);
    expect(midway.headline[2].opacity).toBe(0);
    const replay = storyFrame(9, storyStops.replay);
    expect(replay.hero.height).toBe('1000px');
    expect(replay.replay.opacity).toBe(1);
    expect(replay.replay.transform).toContain('translateY(-250px)');
    const agents = storyFrame(9, storyStops.agents);
    expect(agents.hero.height).toBe('364px');
    expect(agents.replayActive).toBe(false);
    expect(agents.glass.opacity).toBe(1);
  });

  it('staggers the repair tiles and settles the wire and report at the last stop', () => {
    const repair = storyFrame(9, 0.81);
    expect(repair.tiles[0].opacity).toBeGreaterThan(repair.tiles[5].opacity);
    expect(repair.morning.opacity).toBe(0);
    const morning = storyFrame(9, storyStops.morning);
    expect(morning.bars).toEqual([1, 1, 1]);
    expect(morning.wire.opacity).toBe(1);
    expect(morning.morning.opacity).toBe(1);
  });
});
