import React, { useId, useRef, type ReactNode } from 'react';
import {
  Box,
  LayoutDashboard,
  FlaskConical,
  TriangleAlert,
  Wrench,
  CirclePlay,
  Power,
  FileText,
  Settings,
  Activity,
  ArrowRight,
  Clock3,
  ShieldCheck,
  Plug,
  Database,
  ChevronRight,
  Check,
  CircleAlert,
  Link2,
  Play,
  Pause,
  Download,
  Menu,
  Terminal,
  GitBranch,
  Zap,
  Moon,
  Sun,
} from 'lucide-react';
import { gsap, useWorkspaceMotion } from './motion';

const icons = {
  logo: Box,
  overview: LayoutDashboard,
  experiments: FlaskConical,
  incidents: TriangleAlert,
  repairs: Wrench,
  replay: CirclePlay,
  blackout: Power,
  report: FileText,
  settings: Settings,
  activity: Activity,
  arrow: ArrowRight,
  clock: Clock3,
  shield: ShieldCheck,
  power: Power,
  plug: Plug,
  database: Database,
  chevron: ChevronRight,
  check: Check,
  alert: CircleAlert,
  link: Link2,
  play: Play,
  pause: Pause,
  download: Download,
  menu: Menu,
  terminal: Terminal,
  git: GitBranch,
  bolt: Zap,
  moon: Moon,
  sun: Sun,
};

export type IconName = keyof typeof icons;

export function Icon({
  name,
  size = 16,
  className = '',
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const Glyph = icons[name] ?? CircleAlert;
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      aria-hidden="true"
      className={`inline-block shrink-0 ${className}`}
    />
  );
}

export type StatusValue =
  | 'active'
  | 'healthy'
  | 'success'
  | 'warning'
  | 'degraded'
  | 'error'
  | 'failed'
  | 'critical'
  | 'neutral'
  | 'offline';

export interface StatusProps {
  value: string;
  label?: string;
  className?: string;
}

export function Status({ value, label, className = '' }: StatusProps) {
  const state = value.toLowerCase();
  const normalized = ['running', 'active', 'recovering', 'connecting'].includes(state)
    ? 'active'
    : ['passed', 'completed', 'verified', 'open', 'healthy', 'success'].includes(state)
      ? 'success'
      : ['failed', 'rejected', 'interrupted', 'exited', 'violated', 'critical', 'error'].includes(
            state
          )
        ? 'error'
        : ['pending', 'waiting', 'stale', 'inconclusive', 'warning'].includes(state)
          ? 'warning'
          : ['offline', 'unavailable', 'unknown', 'closed'].includes(state)
            ? 'offline'
            : 'neutral';
  const displayLabel = label || value;

  return (
    <span
      className={`status ${normalized} ${className}`}
      data-running={state === 'running' || undefined}
    >
      <span className="status-dot" aria-hidden="true" />
      <span>{displayLabel}</span>
    </span>
  );
}

export function MetricHint({ children, definition }: { children: ReactNode; definition: string }) {
  const id = useId();
  return (
    <span className="metric-hint">
      <button type="button" aria-describedby={id}>
        {children}
      </button>
      <span role="tooltip" id={id}>
        {definition}
      </span>
    </span>
  );
}

export function RecordedCount({ value, animate }: { value: number; animate: boolean }) {
  const display = useRef<HTMLSpanElement>(null);
  useWorkspaceMotion(display, [animate, value], (element) => {
    if (!animate || value <= 0) return;
    gsap.fromTo(
      element,
      { textContent: 0 },
      {
        textContent: value,
        snap: { textContent: 1 },
        duration: 0.25,
        ease: 'power2.out',
      }
    );
  });
  return (
    <span className="recorder-count mono">
      <span ref={display} className="recorder-count-value" aria-hidden="true">
        {value}
      </span>
      <span className="recorder-count-spacer">{value}</span>
    </span>
  );
}

export interface PanelProps {
  title?: string;
  label?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function Panel({ title, label, action, children, className = '' }: PanelProps) {
  const heading = title || label;
  return (
    <div className={`panel ${className}`}>
      {heading && (
        <div className="panel-head">
          <h2>{heading}</h2>
          {title && label && <small className="mono">{label}</small>}
          {action && <div className="panel-action">{action}</div>}
        </div>
      )}
      <div className="panel-body">{children}</div>
    </div>
  );
}

export interface EmptyProps {
  title: string;
  children?: React.ReactNode;
  description?: string;
  className?: string;
}

export function Empty({ title, children, description, className = '' }: EmptyProps) {
  return (
    <div className={`empty ${className}`}>
      <Icon name="activity" />
      <p>
        <strong>{title}</strong>
        {(children ?? description) && <> · {children ?? description}</>}
      </p>
    </div>
  );
}

export interface MetricProps {
  label: string;
  value: string | number;
  detail?: string;
  className?: string;
}

export function Metric({ label, value, detail, className = '' }: MetricProps) {
  return (
    <div className={`metric ${className}`}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {detail && <div className="metric-detail">{detail}</div>}
    </div>
  );
}
