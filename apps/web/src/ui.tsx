import React, { useEffect, useId, useState, type ReactNode } from 'react';

export type IconName =
  | 'logo'
  | 'overview'
  | 'experiments'
  | 'incidents'
  | 'repairs'
  | 'replay'
  | 'blackout'
  | 'report'
  | 'settings'
  | 'activity'
  | 'arrow'
  | 'clock'
  | 'shield'
  | 'power'
  | 'plug'
  | 'database'
  | 'chevron'
  | 'check'
  | 'alert'
  | 'link'
  | 'play'
  | 'pause'
  | 'download'
  | 'menu'
  | 'terminal'
  | 'git'
  | 'bolt';

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export function Icon({ name, size = 16, className = '' }: IconProps) {
  const commonProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: `inline-block shrink-0 ${className}`,
    'aria-hidden': true,
  };

  switch (name) {
    case 'logo':
      return (
        <svg {...commonProps}>
          <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2" />
          <line x1="12" y1="22" x2="12" y2="15.5" />
          <polyline points="22 8.5 12 15.5 2 8.5" />
        </svg>
      );
    case 'overview':
      return (
        <svg {...commonProps}>
          <rect x="3" y="3" width="7" height="7" />
          <rect x="14" y="3" width="7" height="7" />
          <rect x="14" y="14" width="7" height="7" />
          <rect x="3" y="14" width="7" height="7" />
        </svg>
      );
    case 'experiments':
      return (
        <svg {...commonProps}>
          <path d="M9 3h6v4l4 10H5L9 7V3z" />
          <line x1="10" y1="12" x2="14" y2="12" />
        </svg>
      );
    case 'incidents':
      return (
        <svg {...commonProps}>
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    case 'repairs':
      return (
        <svg {...commonProps}>
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
      );
    case 'replay':
      return (
        <svg {...commonProps}>
          <polygon points="5 3 19 12 5 21 5 3" />
        </svg>
      );
    case 'blackout':
      return (
        <svg {...commonProps}>
          <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
          <line x1="12" y1="2" x2="12" y2="12" />
        </svg>
      );
    case 'report':
      return (
        <svg {...commonProps}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case 'activity':
      return (
        <svg {...commonProps}>
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...commonProps}>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...commonProps}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      );
    case 'power':
      return (
        <svg {...commonProps}>
          <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
          <line x1="12" y1="2" x2="12" y2="12" />
        </svg>
      );
    case 'plug':
      return (
        <svg {...commonProps}>
          <path d="M8 3v6m8-6v6M5 9h14m-2 0v3a5 5 0 0 1-10 0V9m5 8v5" />
        </svg>
      );
    case 'database':
      return (
        <svg {...commonProps}>
          <ellipse cx="12" cy="5" rx="9" ry="3" />
          <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
          <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
        </svg>
      );
    case 'chevron':
      return (
        <svg {...commonProps}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      );
    case 'check':
      return (
        <svg {...commonProps}>
          <polyline points="20 6 9 17 4 12" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      );
    case 'link':
      return (
        <svg {...commonProps}>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      );
    case 'play':
      return (
        <svg {...commonProps}>
          <polygon points="5 3 19 12 5 21 5 3" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...commonProps}>
          <rect x="6" y="4" width="4" height="16" />
          <rect x="14" y="4" width="4" height="16" />
        </svg>
      );
    case 'download':
      return (
        <svg {...commonProps}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      );
    case 'menu':
      return (
        <svg {...commonProps}>
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="3" y1="18" x2="21" y2="18" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...commonProps}>
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );
    case 'git':
      return (
        <svg {...commonProps}>
          <circle cx="18" cy="18" r="3" />
          <circle cx="6" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="M18 15V9a6 6 0 0 0-6-6H6" />
        </svg>
      );
    case 'bolt':
      return (
        <svg {...commonProps}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
    default:
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="10" />
        </svg>
      );
  }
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
  const [frame, setFrame] = useState<{ target: number; count: number }>();
  useEffect(() => {
    if (!animate || value <= 0) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotion.matches) return;
    const started = performance.now();
    let request = requestAnimationFrame(function tick(now) {
      const progress = Math.max(0, Math.min((now - started) / 240, 1));
      setFrame({ target: value, count: Math.round(value * (1 - (1 - progress) ** 3)) });
      if (progress < 1) request = requestAnimationFrame(tick);
    });
    const stop = () => {
      cancelAnimationFrame(request);
      setFrame(undefined);
    };
    reducedMotion.addEventListener('change', stop);
    return () => {
      cancelAnimationFrame(request);
      reducedMotion.removeEventListener('change', stop);
    };
  }, [animate, value]);

  const count = animate && frame?.target === value ? frame.count : value;
  return (
    <span className="recorder-count mono">
      <span className="recorder-count-value" aria-hidden="true">
        {count}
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
