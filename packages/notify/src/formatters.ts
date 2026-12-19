import type { ReportDigest } from './digest.js';

export interface SlackPayload {
  readonly text: string;
}

export interface DiscordPayload {
  readonly content: string;
  readonly allowed_mentions: { readonly parse: readonly [] };
}

export interface WhatsAppPayload {
  readonly From: string;
  readonly To: string;
  readonly Body: string;
}

export interface EmailPayload {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export function formatSlackPayload(digest: ReportDigest): SlackPayload {
  return { text: truncateText(escapeSlack(digest.plainText), 40_000) };
}

export function formatDiscordPayload(digest: ReportDigest): DiscordPayload {
  return {
    content: truncateText(digest.plainText, 2_000),
    allowed_mentions: { parse: [] },
  };
}

export function formatWhatsAppPayload(
  digest: ReportDigest,
  from: string,
  to: string
): WhatsAppPayload {
  return { From: from, To: to, Body: truncateText(digest.plainText, 1_600) };
}

export function formatEmailPayload(digest: ReportDigest): EmailPayload {
  const sections = digest.sections
    .map(
      (section) =>
        `<section><h2>${escapeHtml(section.heading)}</h2>${section.lines
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join('')}</section>`
    )
    .join('');
  return {
    subject: truncateText(
      `${digest.executionMode.toUpperCase()} · ${digest.title} · ${digest.runId}`,
      240
    ),
    text: digest.plainText,
    html: `<!doctype html><html><body><p><strong>${escapeHtml(
      `EXECUTION MODE: ${digest.executionMode.toUpperCase()} · RUN: ${digest.runId}`
    )}</strong></p><h1>${escapeHtml(digest.title)}</h1>${sections}</body></html>`,
  };
}

export function formatIMessagePayload(digest: ReportDigest): string {
  return truncateText(digest.plainText, 4_000);
}

export function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  if (maxLength <= 0) return '';
  const end = Math.max(0, maxLength - 1);
  const safeEnd =
    end > 0 &&
    end < value.length &&
    value.charCodeAt(end - 1) >= 0xd800 &&
    value.charCodeAt(end - 1) <= 0xdbff &&
    value.charCodeAt(end) >= 0xdc00 &&
    value.charCodeAt(end) <= 0xdfff
      ? end - 1
      : end;
  return `${value.slice(0, safeEnd)}…`;
}

function escapeSlack(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
