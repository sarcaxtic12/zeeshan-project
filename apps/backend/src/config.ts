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
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  corsOrigins: string[];
  databaseUrl?: string;
  redisUrl?: string;
  sqlitePath: string;
  gemini: {
    apiKey?: string;
    modelFast: string;
    modelDeep: string;
  };
  providers: {
    finnhubApiKey?: string;
    polygonApiKey?: string;
    fmpApiKey?: string;
    twelveDataApiKey?: string;
    marketauxApiKey?: string;
    quiverApiKey?: string;
    secEdgarUserAgent: string;
  };
  push: {
    vapidPublicKey?: string;
    vapidPrivateKey?: string;
    vapidSubject: string;
    fcmServerKey?: string;
  };
  auth: {
    jwtSecret: string;
  };
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

function parseNodeEnv(raw?: string): AppConfig['nodeEnv'] {
  if (raw === 'production' || raw === 'test') {
    return raw;
  }
  return 'development';
}

function parseCorsOrigins(raw?: string): string[] {
  const defaults = [
    'http://localhost:5173',
    'http://localhost:4173',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
  ];
  if (!raw || raw.trim().length === 0) {
    return defaults;
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveSqlitePath(raw?: string): string {
  const target = raw && raw.trim().length > 0 ? raw.trim() : './data/meridian.db';
  return path.isAbsolute(target) ? target : path.resolve(REPO_ROOT, target);
}

export function loadConfig(): AppConfig {
  const parsedPort = Number(process.env.PORT ?? 4000);
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : 4000;

  return {
    repoRoot: REPO_ROOT,
    port,
    nodeEnv: parseNodeEnv(process.env.NODE_ENV),
    corsOrigins: parseCorsOrigins(process.env.CORS_ORIGIN),
    databaseUrl: optionalEnv('DATABASE_URL'),
    redisUrl: optionalEnv('REDIS_URL'),
    sqlitePath: resolveSqlitePath(process.env.SQLITE_PATH),
    gemini: {
      apiKey: optionalEnv('GEMINI_API_KEY'),
      modelFast: optionalEnv('GEMINI_MODEL_FAST') ?? 'gemini-2.5-flash',
      modelDeep: optionalEnv('GEMINI_MODEL_DEEP') ?? 'gemini-2.5-pro',
    },
    providers: {
      finnhubApiKey: optionalEnv('FINNHUB_API_KEY'),
      polygonApiKey: optionalEnv('POLYGON_API_KEY'),
      fmpApiKey: optionalEnv('FMP_API_KEY'),
      twelveDataApiKey: optionalEnv('TWELVE_DATA_API_KEY'),
      marketauxApiKey: optionalEnv('MARKETAUX_API_KEY'),
      quiverApiKey: optionalEnv('QUIVER_API_KEY'),
      secEdgarUserAgent:
        optionalEnv('SEC_EDGAR_USER_AGENT') ??
        'MeridianResearchPlatform/1.0 (contact@meridian-research.example)',
    },
    push: {
      vapidPublicKey: optionalEnv('VAPID_PUBLIC_KEY'),
      vapidPrivateKey: optionalEnv('VAPID_PRIVATE_KEY'),
      vapidSubject:
        optionalEnv('VAPID_SUBJECT') ?? 'mailto:alerts@meridian-research.example',
      fcmServerKey: optionalEnv('FCM_SERVER_KEY'),
    },
    auth: {
      jwtSecret:
        optionalEnv('JWT_SECRET') ??
        'meridian-dev-only-jwt-secret-change-in-production',
    },
  };
}

export const config: AppConfig = loadConfig();
