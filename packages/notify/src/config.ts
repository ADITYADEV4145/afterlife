import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { compareCodeUnits } from '@afterlife/domain';
import { z } from 'zod';

export const REPORT_SECTIONS = [
  'summary',
  'stats',
  'top_incident',
  'repairs',
  'recovery',
  'quality',
  'needs_you',
  'evidence',
  'limitations',
] as const;

export const reportSectionSchema = z.enum(REPORT_SECTIONS);
export type ReportSection = z.infer<typeof reportSectionSchema>;

const itemLimitsSchema = z
  .object({
    topIncident: z.number().int().min(1).max(10).default(1),
    repairs: z.number().int().min(1).max(20).default(5),
    recovery: z.number().int().min(1).max(20).default(5),
    quality: z.number().int().min(1).max(20).default(5),
    needsYou: z.number().int().min(1).max(20).default(5),
    evidence: z.number().int().min(1).max(20).default(8),
    limitations: z.number().int().min(1).max(20).default(5),
  })
  .strict()
  .default({});

export const reportOptionsSchema = z
  .object({
    sections: z
      .array(reportSectionSchema)
      .max(REPORT_SECTIONS.length)
      .default([...REPORT_SECTIONS])
      .refine((sections) => new Set(sections).size === sections.length, {
        message: 'Report sections must not contain duplicates.',
      }),
    itemLimits: itemLimitsSchema,
    sendWhen: z.enum(['always', 'violations', 'needs_human', 'repairs_verified']).default('always'),
    title: z.string().trim().min(1).max(120).optional(),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .default('UTC')
      .refine((timezone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: timezone });
          return true;
        } catch {
          return false;
        }
      }, 'Timezone must be a supported IANA timezone.'),
    dashboardUrl: z
      .string()
      .url()
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.username.length === 0 &&
            url.password.length === 0 &&
            url.search.length === 0 &&
            url.hash.length === 0
          );
        } catch {
          return false;
        }
      }, 'Dashboard URL must not contain credentials, query parameters, or fragments.')
      .optional(),
  })
  .strict();
export type ReportOptions = z.infer<typeof reportOptionsSchema>;

const envNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/);
const channelIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
const phoneSchema = z.string().regex(/^\+\d{6,15}$/);
const whatsappPhoneSchema = z.string().regex(/^whatsapp:\+\d{6,15}$/);
const emailSchema = z.string().email();
const reportFieldSchema = reportOptionsSchema.optional();

const channelBaseShape = {
  id: channelIdSchema,
  enabled: z.boolean().default(true),
  report: reportFieldSchema,
};

const slackChannelSchema = z
  .object({
    ...channelBaseShape,
    type: z.literal('slack'),
    webhookUrlEnv: envNameSchema,
  })
  .strict();

const discordChannelSchema = z
  .object({
    ...channelBaseShape,
    type: z.literal('discord'),
    webhookUrlEnv: envNameSchema,
    username: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

const whatsappChannelSchema = z
  .object({
    ...channelBaseShape,
    type: z.literal('whatsapp'),
    provider: z.literal('twilio'),
    accountSidEnv: envNameSchema,
    authTokenEnv: envNameSchema,
    from: whatsappPhoneSchema,
    to: z.array(whatsappPhoneSchema).min(1).max(10),
    apiBaseUrl: z.string().url().default('https://api.twilio.com'),
  })
  .strict();

const imessageChannelSchema = z
  .object({
    ...channelBaseShape,
    type: z.literal('imessage'),
    to: z
      .array(z.union([phoneSchema, emailSchema]))
      .min(1)
      .max(10),
  })
  .strict();

const emailChannelSchema = z
  .object({
    ...channelBaseShape,
    type: z.literal('email'),
    smtpUrlEnv: envNameSchema,
    from: emailSchema,
    to: z.array(emailSchema).min(1).max(20),
    attachFullReport: z.boolean().default(false),
  })
  .strict();

export const notifyChannelSchema = z.discriminatedUnion('type', [
  slackChannelSchema,
  discordChannelSchema,
  whatsappChannelSchema,
  imessageChannelSchema,
  emailChannelSchema,
]);
export type NotifyChannel = z.infer<typeof notifyChannelSchema>;

export const notifyConfigSchema = z
  .object({
    channels: z.array(notifyChannelSchema).max(40).default([]),
  })
  .strict()
  .superRefine((value, context) => {
    const seen = new Set<string>();
    value.channels.forEach((channel, index) => {
      if (seen.has(channel.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['channels', index, 'id'],
          message: `Duplicate notification channel id: ${channel.id}`,
        });
      }
      seen.add(channel.id);
    });
  });
export type NotifyConfig = z.infer<typeof notifyConfigSchema>;

export interface NotifyChannelStatus {
  readonly id: string;
  readonly type: NotifyChannel['type'];
  readonly enabled: boolean;
  readonly readiness: 'ready' | 'unconfigured' | 'unavailable' | 'disabled';
  readonly missingRequirements: readonly string[];
  readonly recipients: readonly string[];
}

export function loadNotifyConfig(
  rootDir: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): NotifyConfig {
  const configuredPath = env.AFTERLIFE_NOTIFY_CONFIG?.trim();
  const configPath =
    configuredPath === undefined || configuredPath.length === 0
      ? resolve(rootDir, 'afterlife.notify.json')
      : isAbsolute(configuredPath)
        ? configuredPath
        : resolve(rootDir, configuredPath);
  if (!existsSync(configPath)) return notifyConfigSchema.parse({});
  const source = readFileSync(configPath, 'utf8');
  return notifyConfigSchema.parse(JSON.parse(source) as unknown);
}

export function listNotifyChannelStatuses(
  channels: readonly NotifyChannel[],
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform
): NotifyChannelStatus[] {
  return channels.map((channel) => {
    const missingRequirements = channelEnvNames(channel).filter(
      (name) => env[name]?.trim() === undefined || env[name]?.trim() === ''
    );
    const unavailable = channel.type === 'imessage' && platform !== 'darwin';
    return {
      id: channel.id,
      type: channel.type,
      enabled: channel.enabled,
      readiness: !channel.enabled
        ? 'disabled'
        : unavailable
          ? 'unavailable'
          : missingRequirements.length > 0
            ? 'unconfigured'
            : 'ready',
      missingRequirements,
      recipients: getNotifyChannelRecipients(channel).map(maskRecipient),
    };
  });
}

export function channelEnvNames(channel: NotifyChannel): string[] {
  switch (channel.type) {
    case 'slack':
    case 'discord':
      return [channel.webhookUrlEnv];
    case 'whatsapp':
      return [channel.accountSidEnv, channel.authTokenEnv];
    case 'email':
      return [channel.smtpUrlEnv];
    case 'imessage':
      return [];
  }
}

export function getNotifyChannelRecipients(channel: NotifyChannel): string[] {
  switch (channel.type) {
    case 'slack':
    case 'discord':
      return ['webhook'];
    case 'whatsapp':
    case 'imessage':
      return [...channel.to].sort(compareCodeUnits);
    case 'email':
      return [...channel.to].sort(compareCodeUnits);
  }
}

export function maskRecipient(value: string): string {
  if (value === 'webhook') return value;
  if (value.includes(',')) {
    return value
      .split(',')
      .map((recipient) => maskRecipient(recipient.trim()))
      .join(', ');
  }
  if (value.startsWith('whatsapp:')) {
    return `whatsapp:${maskPhone(value.slice('whatsapp:'.length))}`;
  }
  if (/^\+\d+$/.test(value)) return maskPhone(value);
  const at = value.indexOf('@');
  if (at >= 0) return `${value.slice(0, 1)}•••${value.slice(at)}`;
  return value;
}

function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  return `+${digits.slice(0, 2)}•••${digits.slice(-4)}`;
}
