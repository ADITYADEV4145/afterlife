export const stageWidth = 1440;
export const stageHeight = 1036;
export const storyDistance = 2600;
export const repairSplit = 0.74;
export const storyStops = { hero: 0, replay: 0.145, agents: 0.68, repair: 0.89, morning: 1 };
const investigationStart = 0.38;

export function stageAtProgress(s: number) {
  if (s >= 0.96) return 'morning';
  if (s >= repairSplit) return 'repair';
  if (s >= investigationStart) return 'agents';
  return 'replay';
}

const clamp = (x: number) => Math.max(0, Math.min(x, 1));
export const progress = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
const out = (x: number) => 1 - (1 - x) ** 3;
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

export function fitStage(width: number, height: number) {
  const zoom = Math.min(width / stageWidth, height / stageHeight) || 1;
  const viewport = Math.max(height / zoom, stageHeight);
  return { zoom, viewport, inset: (viewport - stageHeight) / 2 };
}

function reveal(k: number, lift = 0, opacity = 1, blur = 14) {
  return {
    opacity: k * opacity,
    filter: `blur(${(1 - k) * blur}px)`,
    transform: `translateY(${(1 - k) * 10 + lift}px)`,
  };
}

export function storyFrame(t: number, s: number) {
  const enter = (a: number, b: number) => out(progress(t, a, b));
  const scroll = (a: number, b: number) => out(progress(s, a, b));
  const ease = (a: number, b: number) => inOut(progress(s, a, b));
  const collapse = ease(0.2, 0.32);
  const fade = 1 - ease(0.015, 0.1);
  const lift = -110 * ease(0, 0.12);
  const rise = enter(1.3, 2.05);
  const climb = ease(0.02, 0.13);
  const sink = ease(0.17, 0.24);
  const switchPanel = ease(repairSplit - 0.035, repairSplit + 0.035);
  const glass = scroll(0.4, 0.47);
  const landscape = scroll(0.32, 0.4);
  const morning = scroll(0.92, 0.99);

  return {
    hero: { height: `${(1000 - 636 * collapse) * enter(0.1, 0.9)}px` },
    nav: { opacity: enter(0.72, 1) },
    brand: { transform: `scale(${0.86 + 0.14 * enter(0.72, 1.15)})` },
    badge: reveal(enter(0.95, 1.3), lift * 1.2, fade),
    headline: [
      reveal(enter(1.1, 1.65), lift, fade),
      reveal(enter(1.32, 1.87), lift * 0.9, fade),
      reveal(enter(1.55, 2.1), lift * 0.8, fade),
    ],
    actions: reveal(enter(1.85, 2.25), lift * 0.7, fade),
    hint: { opacity: progress(t, 2.2, 2.6) * (1 - progress(s, 0, 0.015)) },
    scene: { transform: `scale(${1 + 0.045 * climb * (1 - collapse)})` },
    replay: {
      opacity: rise * (1 - progress(s, 0.2, 0.25)),
      transform: `translateY(${150 * (1 - rise) - 250 * climb + 330 * sink}px) scale(${1 + climb * 0.04})`,
    },
    replayActive: s < 0.18,
    secondHeadline: [reveal(scroll(0.28, 0.33)), reveal(scroll(0.3, 0.35))],
    panel: { opacity: scroll(0.34, 0.4) },
    tabs: { opacity: scroll(0.36, 0.42) },
    bars: [progress(s, 0.4, repairSplit), progress(s, repairSplit, 0.92), progress(s, 0.92, 1)],
    agents: reveal(scroll(investigationStart, 0.44), -switchPanel * 14, 1 - switchPanel, 6),
    repair: reveal(switchPanel, 0, 1, 8),
    landscape: {
      opacity: landscape,
      filter: `blur(${(1 - landscape) * 10}px) brightness(${1 + (1 - landscape) * 0.25})`,
    },
    rock: { transform: `scale(${1 + 0.04 * progress(s, 0.4, 1)})` },
    glass: {
      opacity: glass * (1 - switchPanel),
      transform: `translateY(${(1 - glass) * 16}px) scale(${0.97 + glass * 0.03 - switchPanel * 0.03})`,
      filter: `blur(${(1 - glass) * 8 + switchPanel * 8}px)`,
    },
    notes: [
      reveal(scroll(0.45, 0.49)),
      reveal(scroll(0.5, 0.53)),
      reveal(scroll(0.54, 0.58)),
      reveal(scroll(0.59, 0.63)),
    ],
    tiles: Array.from({ length: 6 }, (_, index) => {
      const k = scroll(repairSplit + 0.02 + index * 0.016, repairSplit + 0.075 + index * 0.016);
      return {
        opacity: k,
        transform: `translateY(${(1 - k) * 14}px) scale(${0.96 + k * 0.04})`,
        filter: `blur(${(1 - k) * 6}px)`,
      };
    }),
    wire: { opacity: scroll(0.9, 0.94), transform: `scaleY(${scroll(0.9, 0.94)})` },
    morning: reveal(morning, 0, 1, 6),
  };
}
