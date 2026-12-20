import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '../api/client';
import type { Replay, Report, Run } from '../api/contract';
import { reconstructState } from '../replay';
import { Empty, Panel } from '../ui';

const repository = 'https://github.com/ADITYADEV4145/afterlife';
const recoveryGuide = repository + '/blob/main/docs/recovery.md';
const names = ['ATLAS', 'CHAOS', 'PHOENIX', 'ARGUS', 'LOKI', 'SUPERVISOR'] as const;
const roles = [
  'Maps the application',
  'Plans interruptions',
  'Prepares repairs',
  'Verifies outcomes',
  'Coordinates failures',
  'Oversees execution',
];
const platforms = [
  'LinkedIn',
  'X',
  'Technical launch thread',
  'GitHub release notes',
  'Developer community',
  'Hackathon submission',
] as const;
const modes = [
  'Engineering update',
  'Founder story',
  'Technical benchmark',
  'Morning recap',
  'Live campaign update',
  'Social launch',
  'Hackathon submission',
] as const;
const templates = [
  'The Interruption',
  'The Recovery',
  'The Morning',
  'The Comparison',
  'The Agents',
] as const;
const headlines = [
  'From failure to evidence',
  'What survived the night',
  'An interrupted operation, investigated',
] as const;
const sizes = { Landscape: [1200, 675], Square: [1080, 1080], Portrait: [1080, 1920] } as const;
type Platform = (typeof platforms)[number];
type Mode = (typeof modes)[number];
type Template = (typeof templates)[number];
type Source = 'SAMPLE' | 'FIXTURE_TEST' | 'RECORDED_REPLAY' | 'LIVE';

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function lastOrderCount(side: Replay['original'] | null): number | null {
  try {
    return count(side && reconstructState(side.frames).orderCount);
  } catch {
    return null;
  }
}

export function publicShareData(
  run: Run | undefined,
  report: Report | null,
  sample: boolean,
  replay?: Replay
) {
  if (!run || run.status !== 'completed' || !report || report.runId !== run.id) return null;
  const stats = report.stats;
  const recovery = [...report.recoveryReceipts]
    .reverse()
    .find(
      (receipt) =>
        receipt.runId === run.id &&
        receipt.outcome === 'completed' &&
        count(receipt.durationMs) !== null
    );
  const matchingReplay = replay?.incidentId === report.incident?.id ? replay : undefined;
  const source: Source = sample
    ? 'SAMPLE'
    : run.mode === 'recorded_replay'
      ? 'RECORDED_REPLAY'
      : run.mode === 'fixture_test'
        ? 'FIXTURE_TEST'
        : 'LIVE';
  return {
    source,
    interruptions: count(stats.applicationInterruptions),
    failures: count(stats.uniqueDefects),
    candidates: count(stats.candidates),
    reviewable: count(stats.acceptedForReview),
    recoveryDuration: count(recovery?.durationMs),
    reusedActions: recovery?.skippedSteps?.length ?? (recovery?.reused.length || null),
    originalOrders: lastOrderCount(matchingReplay?.original ?? null),
    repairedOrders: lastOrderCount(matchingReplay?.candidate ?? null),
    agents: names.flatMap((name, index) => {
      const agent = run.agents.find((entry) => entry.id === name);
      return agent ? [{ name, role: roles[index], completed: count(agent.completed) }] : [];
    }),
  };
}

type PublicData = NonNullable<ReturnType<typeof publicShareData>>;
const value = (count: number | null, unit = '') => (count === null ? 'Not reported' : count + unit);

const modeCopy: Record<Mode, string> = {
  'Engineering update': 'Here’s what the evidence says about the run.',
  'Founder story':
    'We built AFTERLIFE to ask what happens to a business operation when an application stops mid-flight.',
  'Technical benchmark':
    'These are observed run outcomes, not a throughput or performance benchmark.',
  'Morning recap': 'Here’s the handover: what stopped, what failed, and what needs review.',
  'Live campaign update':
    'This is a completed-run update. The evidence label tells you how it was collected.',
  'Social launch':
    'Meet AFTERLIFE, an open-source reliability engineer that works while you sleep.',
  'Hackathon submission':
    'AFTERLIFE prepares repairs and independently checks them before a person decides what to ship.',
};

export function buildShareCaption(
  data: PublicData,
  mode: Mode,
  platform: Platform,
  long: boolean,
  headline: (typeof headlines)[number]
) {
  const observed = [
    ['application interruptions', data.interruptions],
    ['application failure groups', data.failures],
    ['repair candidates', data.candidates],
    ['accepted for review', data.reviewable],
  ] as const;
  const metrics = observed
    .filter(([, n]) => n !== null)
    .map(([label, n]) => n + ' ' + label)
    .join(' · ');
  const facts = metrics ? metrics + '.' : 'No public counts were reported.';
  const intro = `[${data.source}] AFTERLIFE · WeMakeDevs Night Shift`;
  const platformCopy: Record<Platform, string> = {
    LinkedIn: 'What would you want to find in your morning handover?',
    X: 'See the evidence and reproduce the fixture.',
    'Technical launch thread':
      'Start with the fixture, then follow the evidence from interruption to verification.',
    'GitHub release notes':
      'Run the no-key replay locally to inspect the original and patched behavior.',
    'Developer community': 'Try the replay and tell us which failure boundary you would test next.',
    'Hackathon submission':
      'The repository documents the evidence source and which integrations remain unverified.',
  };
  const shortLabels: Record<Platform, string> = {
    LinkedIn: 'Project update',
    X: 'Field note',
    'Technical launch thread': 'Thread opener',
    'GitHub release notes': 'Release note',
    'Developer community': 'Community introduction',
    'Hackathon submission': 'Submission summary',
  };
  if (!long) return [intro, shortLabels[platform] + ' — ' + mode, facts, repository].join('\n');
  return [
    intro,
    platform === 'Technical launch thread' ? 'Opening post — ' + headline : headline,
    modeCopy[mode],
    platform === 'Technical launch thread' ? 'Follow-up — ' + facts : facts,
    'Accepted for review does not mean merged or fully verified.',
    platformCopy[platform],
    repository,
  ].join('\n\n');
}

export function validShareHandles(platform: Platform, handles: string[]) {
  return (
    platform !== 'X' ||
    handles.every((handle) => handle === '' || /^@[A-Za-z0-9_]{1,15}$/.test(handle))
  );
}

function cardDetails(template: Template, data: PublicData) {
  switch (template) {
    case 'The Interruption':
      return [
        value(data.interruptions),
        'Recorded application interruptions',
        data.interruptions !== null && data.interruptions > 0
          ? 'The report recorded an application interruption.'
          : 'The report does not establish an interruption.',
      ];
    case 'The Recovery':
      return [
        value(data.recoveryDuration, ' ms'),
        'Recorded worker recovery duration',
        'Completed actions reused: ' + value(data.reusedActions),
        'Recovery evidence guide: github.com/ADITYADEV4145/afterlife',
      ];
    case 'The Morning':
      return [
        'Good morning, engineering team.',
        'Application failure groups: ' + value(data.failures),
        'Candidates prepared: ' + value(data.candidates),
        'Accepted for review: ' + value(data.reviewable),
        'Next: review the evidence before shipping.',
      ];
    case 'The Comparison':
      return [
        'Order count at the last recorded snapshot',
        'Original: ' + value(data.originalOrders),
        'Candidate: ' + value(data.repairedOrders),
      ];
    case 'The Agents':
      return data.agents.length
        ? data.agents.map(
            (agent) => agent.name + ' · ' + agent.role + ' · completed: ' + value(agent.completed)
          )
        : ['No agent results reported'];
  }
}

function drawCard(
  canvas: HTMLCanvasElement,
  template: Template,
  size: keyof typeof sizes,
  headline: string,
  data: PublicData,
  lines: string[]
) {
  const [width, height] = sizes[size];
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const paper = template === 'The Morning';
  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, paper ? '#ffe9d4' : '#211613');
  background.addColorStop(1, paper ? '#dfac8e' : '#5a392b');
  const ink = paper ? '#291c17' : '#fff5e9';
  const accent = paper ? '#713720' : '#ffbc94';
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  const margin = width * 0.06;
  ctx.strokeStyle = paper ? '#855541' : '#a6745f';
  ctx.lineWidth = 2;
  ctx.strokeRect(margin / 2, margin / 2, width - margin, height - margin);
  const print = (
    text: string,
    x: number,
    y: number,
    font: string,
    color: string,
    max = width - 2 * margin
  ) => {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(text, x, y, max);
  };
  print('AFTERLIFE', margin, margin + 20, 'bold 27px monospace', ink);
  ctx.textAlign = 'right';
  print(data.source, width - margin, margin + 20, 'bold 26px monospace', accent);
  ctx.textAlign = 'left';
  const y = height * (size === 'Portrait' ? 0.34 : 0.28);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  if (template === 'The Agents') {
    for (const [i] of data.agents.entries()) {
      const x = margin + i * 88 + 30;
      ctx.beginPath();
      const sides = 3 + i;
      for (let point = 0; point <= sides; point++) {
        const angle = (point / sides) * Math.PI * 2 - Math.PI / 2;
        const px = x + Math.cos(angle) * 26;
        const py = y + Math.sin(angle) * 26;
        if (point === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  } else if (template === 'The Comparison') {
    for (const [i, end] of [width * 0.43, width - margin].entries()) {
      ctx.beginPath();
      ctx.moveTo(margin, y + i * 22);
      ctx.lineTo(end, y + i * 22);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(margin, y);
    ctx.lineTo(width * 0.28, y);
    ctx.lineTo(width * 0.33, y - 40);
    ctx.lineTo(width * 0.39, y + 31);
    ctx.lineTo(width * 0.44, y);
    if (template === 'The Interruption') ctx.moveTo(width * 0.57, y);
    else ctx.lineTo(width * 0.52, y);
    ctx.lineTo(width - margin, y);
    ctx.stroke();
  }
  print(template.toUpperCase(), margin, y + 77, 'bold 25px monospace', accent);
  print(headline, margin, y + 135, 'bold 63px Manrope Variable, sans-serif', ink);
  const spacing = size === 'Landscape' ? 34 : 49;
  lines.forEach((line, i) =>
    print(line, margin, y + 187 + i * spacing, 'bold 29px Manrope Variable, sans-serif', ink)
  );
  print('WEMAKEDEVS NIGHT SHIFT', margin, height - margin, 'bold 22px monospace', accent);
}

const field: CSSProperties = { display: 'grid', gap: 4, minWidth: 0 };
const wrap: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };

function Choices<T extends string>({
  label,
  options,
  selected,
  select,
}: {
  label: string;
  options: readonly T[];
  selected: T;
  select: (item: T) => void;
}) {
  return (
    <label style={field}>
      {label}
      <select value={selected} onChange={(event) => select(event.target.value as T)}>
        {options.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  );
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ShareStudio({
  run,
  runs,
  report,
  isSample,
  sampleReplay,
  campaignLink,
}: {
  run?: Run;
  runs: Run[];
  report: Report | null;
  isSample: boolean;
  sampleReplay?: Replay;
  campaignLink: (id: string) => string;
}) {
  const [template, setTemplate] = useState<Template>(templates[0]);
  const [headline, setHeadline] = useState<(typeof headlines)[number]>(headlines[0]);
  const [platform, setPlatform] = useState<Platform>(platforms[0]);
  const [mode, setMode] = useState<Mode>(modes[0]);
  const [length, setLength] = useState<'Short' | 'Long'>('Short');
  const [size, setSize] = useState<keyof typeof sizes>('Landscape');
  const [asset, setAsset] = useState<'PNG card' | 'Text draft'>('PNG card');
  const [handles, setHandles] = useState(['', '', '']);
  const [reportSelected, setReportSelected] = useState(true);
  const [approval, setApproval] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [replay, setReplay] = useState<Replay>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const runId = run?.id;
  const incidentId = report?.incident?.id;
  useEffect(() => {
    if (template !== 'The Comparison' || !runId || !incidentId || isSample) return;
    const controller = new AbortController();
    void api
      .replay(runId, incidentId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setReplay(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReplay(undefined);
      });
    return () => controller.abort();
  }, [incidentId, runId, isSample, template]);
  const data = publicShareData(
    run,
    reportSelected ? report : null,
    isSample,
    sampleReplay ?? replay
  );
  const approvedHandles = validShareHandles(platform, handles);
  const caption = data
    ? buildShareCaption(data, mode, platform, length === 'Long', headline) +
      (approvedHandles && platform === 'X' && handles.some(Boolean)
        ? '\n' + handles.filter(Boolean).join(' ')
        : '')
    : '';
  const lines = data ? cardDetails(template, data) : [];
  const token = data
    ? JSON.stringify([
        runId,
        data.source,
        platform,
        template,
        headline,
        caption,
        lines,
        size,
        asset,
      ])
    : null;
  const approved = token !== null && token === approval && approvedHandles;
  const composer =
    data && data.source !== 'SAMPLE' && platform === 'LinkedIn'
      ? 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(repository)
      : data && data.source !== 'SAMPLE' && platform === 'X' && caption.length <= 280
        ? 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(caption)
        : null;
  const cardData = JSON.stringify(data);
  useEffect(() => {
    const element = canvas.current;
    const model = JSON.parse(cardData) as PublicData | null;
    if (!element || !model) return;
    const render = () =>
      drawCard(element, template, size, headline, model, cardDetails(template, model));
    render();
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) render();
    });
    return () => {
      active = false;
    };
  }, [cardData, headline, size, template]);

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Share Studio</h1>
          <p>Turn a completed handover into a public draft. Nothing publishes automatically.</p>
        </div>
        {data && <span className="badge">{data.source}</span>}
      </header>
      <div className="split">
        <Panel title="Configure asset" label="01 / SOURCE">
          <div className="stack">
            <label style={field}>
              Campaign
              <select
                value={runId ?? ''}
                onChange={(event) => window.location.assign(campaignLink(event.target.value))}
              >
                {!runId && (
                  <option value="" disabled>
                    Select a campaign
                  </option>
                )}
                {runs.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.startedAt.slice(0, 10)} · {isSample ? 'SAMPLE' : item.mode.toUpperCase()}{' '}
                    · {item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label style={field}>
              Report
              <select
                value={reportSelected && report ? 'morning' : ''}
                onChange={(event) => setReportSelected(event.target.value === 'morning')}
                disabled={run?.status !== 'completed' || !report}
              >
                <option value="">No report selected</option>
                {report && (
                  <option value="morning">
                    Morning Report · {report.generatedAt.slice(0, 10)}
                  </option>
                )}
              </select>
            </label>
            <Choices label="Content mode" options={modes} selected={mode} select={setMode} />
            <Choices
              label="Asset type"
              options={['PNG card', 'Text draft']}
              selected={asset}
              select={setAsset}
            />
            <Choices
              label="Platform"
              options={platforms}
              selected={platform}
              select={setPlatform}
            />
            <Choices
              label="Template"
              options={templates}
              selected={template}
              select={setTemplate}
            />
            <Choices
              label="Aspect ratio"
              options={['Landscape', 'Square', 'Portrait']}
              selected={size}
              select={setSize}
            />
            <Choices
              label="Headline"
              options={headlines}
              selected={headline}
              select={setHeadline}
            />
            <Choices
              label="Caption length"
              options={['Short', 'Long']}
              selected={length}
              select={setLength}
            />
            <details>
              <summary>Official account handles (optional, for X)</summary>
              <p className="muted">
                Verify each handle on the platform before you enter it. No account is prefilled.
              </p>
              {['Sonar', 'Future AGI', 'WeMakeDevs'].map((name, index) => (
                <label key={name} style={field}>
                  {name}
                  <input
                    value={handles[index]}
                    maxLength={16}
                    onChange={(event) =>
                      setHandles((previous) =>
                        previous.map((handle, i) => (index === i ? event.target.value : handle))
                      )
                    }
                  />
                </label>
              ))}
              {!approvedHandles && (
                <p role="alert">Enter an X handle starting with @, or leave the field blank.</p>
              )}
            </details>
            <p className="muted">Video export is not implemented.</p>
          </div>
        </Panel>
        <Panel title="Public preview" label="02 / REVIEW">
          {!data ? (
            <Empty
              title="No completed report selected"
              description="Select a completed campaign with an available Morning Report."
            />
          ) : (
            <div className="stack">
              <canvas
                ref={canvas}
                role="img"
                aria-label={[data.source, template, headline, ...lines].join('. ')}
                style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 12 }}
              />
              {template === 'The Recovery' && (
                <a href={recoveryGuide}>Read the public recovery evidence guide</a>
              )}
              <label style={field}>
                Public caption
                <textarea value={caption} readOnly rows={6} />
              </label>
              <p className="muted">
                Only fixed public labels and validated aggregate counts are included. Source IDs,
                logs, customer details and report text are excluded.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={!approvedHandles}
                  onChange={(event) => {
                    setApproval(event.target.checked ? token : null);
                    setFeedback('');
                  }}
                />{' '}
                I reviewed this public preview and approve this export.
              </label>
              <div style={wrap}>
                <button
                  className="button primary-action"
                  disabled={!approved}
                  onClick={() => {
                    if (asset === 'Text draft')
                      save(
                        new Blob([caption], { type: 'text/plain;charset=utf-8' }),
                        'afterlife-draft.txt'
                      );
                    else
                      canvas.current?.toBlob((blob) => {
                        if (blob) save(blob, 'afterlife-card.png');
                        else setFeedback('Image export failed.');
                      }, 'image/png');
                  }}
                >
                  {asset === 'PNG card' ? 'Download image' : 'Export text'}
                </button>
                <button
                  className="button"
                  disabled={!approved}
                  onClick={() => {
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(caption);
                        setFeedback('Caption copied.');
                      } catch {
                        setFeedback(
                          'Clipboard unavailable. Select and copy the public caption manually.'
                        );
                      }
                    })();
                  }}
                >
                  Copy caption
                </button>
                {approved && composer && (
                  <a className="button" href={composer} target="_blank" rel="noopener noreferrer">
                    Open {platform} composer ↗
                  </a>
                )}
              </div>
              {data.source === 'SAMPLE' ? (
                <small>Platform composers are disabled for SAMPLE records.</small>
              ) : platform === 'LinkedIn' ? (
                <small>
                  LinkedIn opens a repository share draft. Copy the caption and paste it there.
                </small>
              ) : platform === 'X' && !composer ? (
                <small>Choose a shorter draft to open the X composer.</small>
              ) : !composer ? (
                <small>Copy or export this draft and post it manually.</small>
              ) : null}
              <p role="status">{feedback}</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
