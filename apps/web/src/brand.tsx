import { useId, type ComponentType } from 'react';
import {
  AudioLines,
  Compass,
  Eye,
  Flame,
  Mail,
  Radar,
  VenetianMask,
  Zap,
  type LucideProps,
} from 'lucide-react';
import {
  siDiscord,
  siGithub,
  siImessage,
  siSonarqubecloud,
  siWhatsapp,
  type SimpleIcon,
} from 'simple-icons';

export function BrandMark({ size = 28 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f6b36b" />
          <stop offset="0.55" stopColor="#e2683f" />
          <stop offset="1" stopColor="#8f2f3a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#${gradient})`} />
      <g fill="none" stroke="#fff8ef" strokeLinecap="round" strokeLinejoin="round">
        <path className="brand-mark-ring" d="M43.6 18.4A19 19 0 1 0 50.5 35" strokeWidth="5" />
        <path d="M40.5 12.5 45.2 19l-7.6 2.4" strokeWidth="5" />
        <path className="brand-mark-pulse" d="M19 33h6.5l3.5-8 6 15 3.5-7H45" strokeWidth="4" />
      </g>
    </svg>
  );
}

const agentMarks: Record<string, { glyph: ComponentType<LucideProps>; tone: string }> = {
  ATLAS: { glyph: Compass, tone: 'atlas' },
  CHAOS: { glyph: Zap, tone: 'chaos' },
  PHOENIX: { glyph: Flame, tone: 'phoenix' },
  ARGUS: { glyph: Eye, tone: 'argus' },
  LOKI: { glyph: VenetianMask, tone: 'loki' },
  SUPERVISOR: { glyph: Radar, tone: 'supervisor' },
};

export function AgentMark({ id, size = 28 }: { id: string; size?: number }) {
  const mark = agentMarks[id];
  if (!mark) return <span className="logo-tile logo-monogram">{id.slice(0, 1)}</span>;
  const Glyph = mark.glyph;
  return (
    <span
      className="logo-tile agent-mark"
      data-agent={mark.tone}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Glyph size={Math.round(size * 0.56)} strokeWidth={2} />
    </span>
  );
}

type ProviderMark =
  | { kind: 'brand'; icon: SimpleIcon }
  | { kind: 'glyph'; glyph: ComponentType<LucideProps>; color: string }
  | { kind: 'monogram'; text: string; color: string };

const providerMarks: Record<string, ProviderMark> = {
  Slack: { kind: 'monogram', text: '#', color: '#4a154b' },
  Discord: { kind: 'brand', icon: siDiscord },
  Email: { kind: 'glyph', glyph: Mail, color: '#b4532a' },
  'WhatsApp Business': { kind: 'brand', icon: siWhatsapp },
  'Apple Messages': { kind: 'brand', icon: siImessage },
  'Voice briefing': { kind: 'glyph', glyph: AudioLines, color: '#6b4fa3' },
  GitHub: { kind: 'brand', icon: siGithub },
  SonarQube: { kind: 'brand', icon: siSonarqubecloud },
  Omega: { kind: 'monogram', text: 'Ω', color: '#2f3a8f' },
  Tirion: { kind: 'monogram', text: 'T', color: '#0f6b5c' },
};

export function ProviderLogo({ name, size = 28 }: { name: string; size?: number }) {
  const mark = providerMarks[name] ?? {
    kind: 'monogram',
    text: name.slice(0, 1),
    color: '#6b5a4c',
  };
  const style = { width: size, height: size };
  if (mark.kind === 'brand')
    return (
      <span
        className="logo-tile provider-logo"
        style={{ ...style, background: `#${mark.icon.hex}` }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(size * 0.58)} height={Math.round(size * 0.58)}>
          <path d={mark.icon.path} fill="#fff" />
        </svg>
      </span>
    );
  if (mark.kind === 'glyph') {
    const Glyph = mark.glyph;
    return (
      <span
        className="logo-tile provider-logo"
        style={{ ...style, background: mark.color }}
        aria-hidden="true"
      >
        <Glyph size={Math.round(size * 0.56)} strokeWidth={2} color="#fff" />
      </span>
    );
  }
  return (
    <span
      className="logo-tile provider-logo logo-monogram"
      style={{ ...style, background: mark.color, fontSize: Math.round(size * 0.5) }}
      aria-hidden="true"
    >
      {mark.text}
    </span>
  );
}
