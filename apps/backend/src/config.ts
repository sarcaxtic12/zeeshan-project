import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// apps/backend/src -> repo root is 3 levels up
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function loadEnvFiles(): void {
  const candidates = [
    path.join(REPO_ROOT, '.env'),
    path.join(process.cwd(), '.env'),
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  }
}

loadEnvFiles();

export interface AppConfig {
  repoRoot: string;
  host: string;
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  corsOrigins: string[];
  sqlitePath: string;
  serveStaticWeb: boolean;
  publicBaseUrl?: string;
  serverAccessToken?: string;
  adminUsername: string;
  adminSecret: string;
  maxPendingUsers: number;
  activityLogMaxRows: number;
  activityLogRetentionDays: number;
  secUserAgent: string;
  finnhubApiKey?: string;
  gemini: {
    apiKey?: string;
    triageModel: string;
    chatModel: string;
    dailyCapTriage: number;
    dailyCapChat: number;
    maxRpm: number;
    modelFast: string;
    modelDeep: string;
  };
  discord: {
    botToken?: string;
    guildId?: string;
    ownerUserId?: string;
    channelCritical?: string;
    channelWatchlist?: string;
    channelFilings?: string;
    channelHealth?: string;
  };
  providers: {
    finnhubApiKey?: string;
    secEdgarUserAgent: string;
  };
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNodeEnv(raw?: string): AppConfig['nodeEnv'] {
  if (raw === 'production' || raw === 'test') {
    return raw;
  }
  return 'development';
}

function parseCorsOrigins(raw?: string, publicBaseUrl?: string): string[] {
  const defaults = [
    'http://127.0.0.1:4100',
    'http://localhost:4100',
    'http://localhost:5173',
    'http://localhost:4173',
    'http://localhost',
    'https://localhost',
  ];
  if (publicBaseUrl) {
    defaults.push(publicBaseUrl.replace(/\/+$/, ''));
  }
  if (!raw || raw.trim().length === 0) {
    return Array.from(new Set(defaults));
  }
  const custom = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...custom, ...defaults]));
}

function resolveSqlitePath(raw?: string): string {
  const target =
    raw && raw.trim().length > 0 ? raw.trim() : './data/meridian.db';
  if (target === ':memory:') return target;
  return path.isAbsolute(target) ? target : path.resolve(REPO_ROOT, target);
}

export function loadConfig(): AppConfig {
  const parsedPort = Number(process.env.PORT ?? 4100);
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : 4100;

  const host = optionalEnv('HOST') ?? '127.0.0.1';
  const publicBaseUrl = optionalEnv('PUBLIC_BASE_URL');
  const serveStaticWeb =
    (optionalEnv('SERVE_STATIC_WEB') ?? 'true').toLowerCase() !== 'false';

  const triageModel =
    optionalEnv('GEMINI_TRIAGE_MODEL') ?? 'gemini-2.5-flash-lite';
  const chatModel =
    optionalEnv('GEMINI_CHAT_MODEL') ??
    optionalEnv('GEMINI_MODEL_FAST') ??
    'gemini-2.5-flash';
  const deepModel = optionalEnv('GEMINI_MODEL_DEEP') ?? chatModel;

  const secUserAgent =
    optionalEnv('SEC_EDGAR_USER_AGENT') ??
    'MeridianPersonalServer/2.0 (contact@meridian-research.example)';
  const finnhubApiKey = optionalEnv('FINNHUB_API_KEY');

  return {
    repoRoot: REPO_ROOT,
    host,
    port,
    nodeEnv: parseNodeEnv(process.env.NODE_ENV),
    corsOrigins: parseCorsOrigins(process.env.CORS_ORIGIN, publicBaseUrl),
    sqlitePath: resolveSqlitePath(process.env.SQLITE_PATH),
    serveStaticWeb,
    publicBaseUrl,
    serverAccessToken: optionalEnv('SERVER_ACCESS_TOKEN'),
    adminUsername: optionalEnv('ADMIN_USERNAME') ?? '',
    adminSecret: optionalEnv('ADMIN_SECRET') ?? '',
    maxPendingUsers: parsePositiveInt(optionalEnv('MAX_PENDING_USERS'), 25),
    activityLogMaxRows: parsePositiveInt(
      optionalEnv('ACTIVITY_LOG_MAX_ROWS'),
      5000,
    ),
    activityLogRetentionDays: parsePositiveInt(
      optionalEnv('ACTIVITY_LOG_RETENTION_DAYS'),
      30,
    ),
    secUserAgent,
    finnhubApiKey,
    gemini: {
      apiKey: optionalEnv('GEMINI_API_KEY'),
      triageModel,
      chatModel,
      dailyCapTriage: parsePositiveInt(
        optionalEnv('GEMINI_DAILY_CAP_TRIAGE'),
        400,
      ),
      dailyCapChat: parsePositiveInt(optionalEnv('GEMINI_DAILY_CAP_CHAT'), 150),
      maxRpm: parsePositiveInt(optionalEnv('GEMINI_MAX_RPM'), 10),
      modelFast: chatModel,
      modelDeep: deepModel,
    },
    discord: {
      botToken: optionalEnv('DISCORD_BOT_TOKEN'),
      guildId: optionalEnv('DISCORD_GUILD_ID'),
      ownerUserId: optionalEnv('DISCORD_OWNER_USER_ID'),
      channelCritical: optionalEnv('DISCORD_CHANNEL_CRITICAL'),
      channelWatchlist: optionalEnv('DISCORD_CHANNEL_WATCHLIST'),
      channelFilings: optionalEnv('DISCORD_CHANNEL_FILINGS'),
      channelHealth: optionalEnv('DISCORD_CHANNEL_HEALTH'),
    },
    providers: {
      finnhubApiKey,
      secEdgarUserAgent: secUserAgent,
    },
  };
}

export const config: AppConfig = loadConfig();
