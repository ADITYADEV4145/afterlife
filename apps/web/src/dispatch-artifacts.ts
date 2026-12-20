import type { Handover } from './api/contract';

export const artifactLayouts = {
  Social: [1200, 630],
  Square: [1080, 1080],
  Portrait: [1080, 1350],
  Story: [1080, 1920],
} as const;
export type ArtifactLayout = keyof typeof artifactLayouts;

export function evidenceLabel(source: Handover['source']) {
  return source === 'SAMPLE' ? 'SAMPLE FIXTURE' : source;
}

export function reportArt(report: Handover, layout: ArtifactLayout) {
  const [width, height] = artifactLayouts[layout];
  const { incidents, unresolvedIncidents, acceptedRepairs } = report.measurements;
  const facts = [
    { label: 'Incidents', value: incidents.value },
    { label: 'Unresolved', value: unresolvedIncidents.value },
    { label: 'Ready for review', value: acceptedRepairs.value },
  ];
  const narrow = layout !== 'Social';
  const cards = facts
    .map(({ label, value }, i) => {
      const x = narrow ? 80 : 80 + i * 352;
      const y = narrow ? 360 + i * ((height - 400) / 3) : 338;
      return `<g transform="translate(${x} ${y})">
      <rect width="${narrow ? width - 160 : 338}" height="160" rx="24" fill="#efe1d2"/>
      <text x="28" y="58" fill="#634838" font-size="26">${label}</text>
      <text x="28" y="118" fill="#29211c" font-size="44" font-weight="700">${value ?? 'Not measured'}</text>
    </g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Redacted AFTERLIFE handover">
    <rect width="100%" height="100%" fill="#faf2e7"/>
    <g font-family="system-ui, sans-serif">
      <text x="80" y="114" fill="#724027" font-size="28" letter-spacing="4">AFTERLIFE · ${evidenceLabel(report.source)}</text>
      <text x="80" y="208" fill="#29211c" font-size="76" font-weight="700">The Morning After</text>
      <text x="80" y="275" fill="#634838" font-size="32">${report.outcome.replaceAll('_', ' ')}</text>
      ${cards}
      <text x="80" y="${height - 53}" fill="#634838" font-size="23">Public digest · Worker recoveries: ${report.measurements.successfulRecoveries.value ?? 'Not measured'}</text>
    </g>
  </svg>`;
}

export function artifactUrl(report: Handover, layout: ArtifactLayout) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(reportArt(report, layout));
}

export function downloadFile(name: string, mime: string, value: string) {
  const url = URL.createObjectURL(new Blob([value], { type: mime + ';charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
