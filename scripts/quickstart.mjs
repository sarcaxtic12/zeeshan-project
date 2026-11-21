#!/usr/bin/env node
/**
 * Meridian V2 — Workspace Bootstrap, Readiness Validator & Quickstart Launcher
 *
 * Defaults to V2 Broken-Laptop Coexistence settings:
 *   - HOST=127.0.0.1, PORT=4100
 *   - Single-owner node:sqlite WAL database (./data/meridian.db)
 *   - Zero Postgres / Redis / VAPID / JWT checks
 *   - Checks GEMINI_API_KEY, DISCORD_BOT_TOKEN, SEC_EDGAR_USER_AGENT, and
 *     5-year real Yahoo OHLCV history (flagging any legacy synthetic rows)
 *
 * Supports `--check` dry-run mode for automated tests and CI verification.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

// Top 12 Bellwethers * ~1,250 trading days (5Y) = ~15,000 rows minimum in V2
const MIN_V2_BACKFILL_ROWS = 10_000;
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_BACKEND_PORT = 4100;
const WEB_DEV_PORT = 5173;

function parseArgs(argv) {
  let checkOnly = false;
  let openBrowser = false;
  let noBackfill = false;
  let forceBackfill = false;
  let mode = 'prod';
  let showHelp = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--dry-run') {
      checkOnly = true;
    } else if (arg === '--open') {
      openBrowser = true;
    } else if (arg === '--no-backfill') {
      noBackfill = true;
    } else if (arg === '--force-backfill' || arg === '--force' || arg === '--backfill-force') {
      forceBackfill = true;
    } else if (arg === '--prod') {
      mode = 'prod';
    } else if (arg === '--dev') {
      mode = 'dev';
    } else if (arg === '--mode' && i + 1 < argv.length) {
      const next = argv[i + 1];
      if (next !== 'prod' && next !== 'dev') {
        console.error(`[quickstart] Invalid --mode value: ${next} (expected 'prod' or 'dev')`);
        process.exit(1);
      }
      mode = next;
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else {
      console.error(`[quickstart] Unknown option: ${arg}`);
      printUsage();
      process.exit(1);
    }
  }

  return {
    checkOnly,
    openBrowser,
    noBackfill,
    forceBackfill,
    mode,
    showHelp,
  };
}

function printUsage() {
  console.log(
    `
Meridian V2 Quickstart & Readiness Checker

Usage:
  node scripts/quickstart.mjs [options]
  npm run quickstart [-- --check] [-- --open] [-- --dev] [-- --force-backfill]

Options:
  --check            Dry-run readiness check (Node >=22, .env, Gemini/Discord/SEC keys, SQLite); exits 0
  --prod             Launch single-process production server on http://127.0.0.1:4100 (default)
  --dev              Launch hot-reloading backend + Vite dev server (http://localhost:5173)
  --force-backfill   Run --force 5-year real Yahoo Finance OHLCV backfill before starting
  --no-backfill      Skip automatic SQLite OHLCV backfill check
  --open             Open the web app in your default browser once ready
  -h, --help         Show this help message
`.trim(),
  );
}

function parseEnvFile(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) {
    return result;
  }
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function getConfigValue(envMap, key, fallback = '') {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.trim().length > 0) {
    return fromProcess.trim();
  }
  const fromFile = envMap[key];
  if (typeof fromFile === 'string' && fromFile.trim().length > 0) {
    return fromFile.trim();
  }
  return fallback;
}

function ensureEnvFile() {
  const envPath = path.join(REPO_ROOT, '.env');
  const examplePath = path.join(REPO_ROOT, '.env.example');
  if (fs.existsSync(envPath)) {
    return { created: false, envPath };
  }
  if (fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, envPath);
    return { created: true, envPath };
  }
  const minimalV2Env = [
    'NODE_ENV=production',
    `HOST=${DEFAULT_HOST}`,
    `PORT=${DEFAULT_BACKEND_PORT}`,
    'SQLITE_PATH=./data/meridian.db',
    'SERVE_STATIC_WEB=true',
    'SEC_EDGAR_USER_AGENT=MeridianPersonalServer/2.0 (contact@example.com)',
    '',
  ].join('\n');
  fs.writeFileSync(envPath, minimalV2Env, 'utf8');
  return { created: true, envPath };
}

function verifyNodeVersion() {
  const raw = process.versions.node || '0.0.0';
  const major = Number(raw.split('.')[0]);
  if (!Number.isFinite(major) || major < 22) {
    throw new Error(`Node.js >= 22.0.0 is required for built-in node:sqlite (found v${raw}).`);
  }
  return `v${raw}`;
}

function getNewestMtimeMs(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let newest = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        stack.push(fullPath);
      } else if (entry.isFile()) {
        const mtime = fs.statSync(fullPath).mtimeMs;
        if (mtime > newest) newest = mtime;
      }
    }
  }
  return newest;
}

function isSharedBuiltAndFresh() {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'shared', 'dist', 'src', 'index.js'),
    path.join(REPO_ROOT, 'packages', 'shared', 'dist', 'index.js'),
  ];
  const distPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!distPath) {
    return false;
  }
  const distMtime = fs.statSync(distPath).mtimeMs;
  const srcMtime = getNewestMtimeMs(path.join(REPO_ROOT, 'packages', 'shared', 'src'));
  const dataMtime = getNewestMtimeMs(path.join(REPO_ROOT, 'packages', 'shared', 'data'));
  return distMtime >= Math.max(srcMtime, dataMtime);
}

function checkBuildArtifacts() {
  const sharedBuilt = isSharedBuiltAndFresh();
  const backendBuilt = fs.existsSync(path.join(REPO_ROOT, 'apps', 'backend', 'dist', 'index.js'));
  const webBuilt = fs.existsSync(path.join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html'));
  return { sharedBuilt, backendBuilt, webBuilt };
}

function checkV2EnvReadiness(envMap) {
  const geminiKey = getConfigValue(envMap, 'GEMINI_API_KEY');
  const geminiTriageModel = getConfigValue(envMap, 'GEMINI_TRIAGE_MODEL', 'gemini-2.5-flash-lite');
  const geminiChatModel = getConfigValue(envMap, 'GEMINI_CHAT_MODEL', 'gemini-2.5-flash');

  const discordToken = getConfigValue(envMap, 'DISCORD_BOT_TOKEN');
  const discordGuildId = getConfigValue(envMap, 'DISCORD_GUILD_ID');
  const discordOwnerId = getConfigValue(envMap, 'DISCORD_OWNER_USER_ID');
  const discordChannels = [
    getConfigValue(envMap, 'DISCORD_CHANNEL_CRITICAL'),
    getConfigValue(envMap, 'DISCORD_CHANNEL_WATCHLIST'),
    getConfigValue(envMap, 'DISCORD_CHANNEL_FILINGS'),
    getConfigValue(envMap, 'DISCORD_CHANNEL_HEALTH'),
  ].filter(Boolean);

  const secUserAgent = getConfigValue(envMap, 'SEC_EDGAR_USER_AGENT');
  const secUserAgentValid =
    secUserAgent.length >= 12 &&
    !secUserAgent.includes('your-email@example.com') &&
    (secUserAgent.includes('@') || secUserAgent.includes('http'));

  const publicBaseUrl = getConfigValue(envMap, 'PUBLIC_BASE_URL');
  const finnhubKey = getConfigValue(envMap, 'FINNHUB_API_KEY');

  return {
    hasGeminiKey: geminiKey.length > 0,
    geminiTriageModel,
    geminiChatModel,
    hasDiscordToken: discordToken.length > 0,
    hasDiscordGuild: discordGuildId.length > 0,
    hasDiscordOwner: discordOwnerId.length > 0,
    discordChannelCount: discordChannels.length,
    secUserAgent: secUserAgent || '(unset)',
    secUserAgentValid,
    publicBaseUrl,
    hasFinnhubKey: finnhubKey.length > 0,
  };
}

function checkSqliteBackfill(sqlitePath) {
  if (!fs.existsSync(sqlitePath)) {
    return {
      needed: true,
      rows: 0,
      syntheticRows: 0,
      reason: 'database file missing',
    };
  }

  let db;
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true });
    const row = db.prepare('SELECT COUNT(*) AS count FROM ohlcv_daily').get();
    const rows = Number(row?.count ?? 0);

    // Check if data_source column exists and whether any legacy synthetic bars remain
    let syntheticRows = 0;
    try {
      const cols = db.prepare('PRAGMA table_info(ohlcv_daily)').all();
      const hasDataSource = Array.isArray(cols) && cols.some((col) => col.name === 'data_source');
      if (hasDataSource) {
        const syn = db
          .prepare("SELECT COUNT(*) AS count FROM ohlcv_daily WHERE data_source != 'yahoo'")
          .get();
        syntheticRows = Number(syn?.count ?? 0);
      }
    } catch {
      // Ignore if table_info check fails
    }

    if (syntheticRows > 0) {
      return {
        needed: true,
        rows,
        syntheticRows,
        reason: `${syntheticRows.toLocaleString()} legacy non-Yahoo OHLCV rows detected (requires --force real backfill)`,
      };
    }

    if (!Number.isFinite(rows) || rows < MIN_V2_BACKFILL_ROWS) {
      return {
        needed: true,
        rows,
        syntheticRows: 0,
        reason: `ohlcv_daily has ${rows.toLocaleString()} rows (< ${MIN_V2_BACKFILL_ROWS.toLocaleString()} V2 threshold)`,
      };
    }

    return { needed: false, rows, syntheticRows: 0, reason: 'ok' };
  } catch (err) {
    return {
      needed: true,
      rows: 0,
      syntheticRows: 0,
      reason: err instanceof Error ? err.message : 'unable to query ohlcv_daily',
    };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failure
    }
  }
}

function runShellCommand(commandLine, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, {
      cwd: REPO_ROOT,
      shell: true,
      stdio: 'inherit',
      env: { ...process.env, ...envOverrides },
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `Command "${commandLine}" exited with ${
              code !== null ? `code ${code}` : `signal ${signal}`
            }`,
          ),
        );
      }
    });
  });
}

async function runBackfill({ force = false } = {}) {
  const pkgPath = path.join(REPO_ROOT, 'package.json');
  let hasForceScript = false;
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      hasForceScript = Boolean(pkg?.scripts?.['backfill:force']);
    } catch {
      hasForceScript = false;
    }
  }

  if (force) {
    if (hasForceScript) {
      await runShellCommand('npm run backfill:force');
    } else {
      await runShellCommand('npm run backfill -w @meridian/backend -- --force');
    }
  } else {
    await runShellCommand('npm run backfill');
  }
}

function isPortListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (listening) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(300);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function isPortInUse(port, host = '127.0.0.1') {
  const listening = await isPortListening(port, host);
  if (listening) {
    return true;
  }

  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      resolve(Boolean(err && typeof err === 'object' && err.code === 'EADDRINUSE'));
    });
    server.once('listening', () => {
      server.close(() => resolve(false));
    });
    server.listen(port, host);
  });
}

async function pollHttpReady(url, { timeoutMs, isAborted }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isAborted()) {
      return false;
    }
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.status < 500) {
        return true;
      }
    } catch {
      // server still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

function launchBrowser(url) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }
    if (process.platform === 'darwin') {
      const child = spawn('open', [url], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }
    const child = spawn('xdg-open', [url], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    // Non-fatal in headless environments
  }
}

function printDiagnosticReport({
  nodeVersion,
  host,
  backendPort,
  sqlitePath,
  sqliteCheck,
  envReadiness,
  builds,
  mode,
}) {
  const divider = '─'.repeat(72);
  const relSqlite = path.relative(REPO_ROOT, sqlitePath) || './data/meridian.db';

  const geminiLine = envReadiness.hasGeminiKey
    ? `Configured (triage=${envReadiness.geminiTriageModel}, chat=${envReadiness.geminiChatModel})`
    : 'Not set in .env (Stage-1 heuristic triage active; add free GEMINI_API_KEY from aistudio.google.com)';

  const discordLine = envReadiness.hasDiscordToken
    ? `Configured (guild=${envReadiness.hasDiscordGuild ? 'yes' : 'no'}, owner=${
        envReadiness.hasDiscordOwner ? 'yes' : 'no'
      }, channels=${envReadiness.discordChannelCount})`
    : 'Not set in .env (Discord Bot will stay disabled; Web UI & Triage Radar remain 100% active)';

  const secLine = envReadiness.secUserAgentValid
    ? `Configured (${envReadiness.secUserAgent})`
    : `Needs contact email in .env SEC_EDGAR_USER_AGENT (currently: ${envReadiness.secUserAgent})`;

  const sqliteLine = sqliteCheck.needed
    ? `Needs backfill (${sqliteCheck.reason})`
    : `Ready (${sqliteCheck.rows.toLocaleString()} real Yahoo OHLCV rows in ${relSqlite})`;

  console.log('');
  console.log(divider);
  console.log('  MERIDIAN V2 — WORKSPACE READINESS & CONFIGURATION SUMMARY');
  console.log(divider);
  console.log(`  Node Runtime:    ${nodeVersion} (built-in node:sqlite WAL)`);
  console.log(`  Launch Mode:     ${mode === 'prod' ? 'Single-Process Prod (API + WS + PWA + Discord)' : 'Development (backend + Vite)'}`);
  console.log(`  Server Bind:     http://${host}:${backendPort}`);
  console.log(`  Tailscale PWA:   ${envReadiness.publicBaseUrl || `tailscale serve --bg --https=8443 http://${host}:${backendPort}`}`);
  console.log(`  SQLite Storage:  ${sqliteLine}`);
  console.log(`  Builds Ready:    shared=${builds.sharedBuilt ? 'yes' : 'no'} | backend=${builds.backendBuilt ? 'yes' : 'no'} | web=${builds.webBuilt ? 'yes' : 'no'}`);
  console.log(`  Gemini Free AI:  ${geminiLine}`);
  console.log(`  Discord Bot:     ${discordLine}`);
  console.log(`  SEC EDGAR UA:    ${secLine}`);
  console.log(divider);
  console.log('');
}

async function main() {
  const {
    checkOnly,
    openBrowser,
    noBackfill,
    forceBackfill,
    mode,
    showHelp,
  } = parseArgs(process.argv.slice(2));

  if (showHelp) {
    printUsage();
    return;
  }

  const nodeVersion = verifyNodeVersion();
  const { created: envCreated, envPath } = ensureEnvFile();
  if (envCreated) {
    console.log(`[quickstart] Created ${path.relative(REPO_ROOT, envPath)} from template.`);
  }

  const envMap = parseEnvFile(envPath);
  const host = getConfigValue(envMap, 'HOST', DEFAULT_HOST);
  const isLegacyV1EnvTemplate =
    !process.env.PORT &&
    envMap.PORT === '4000' &&
    ('VAPID_PUBLIC_KEY' in envMap || 'JWT_SECRET' in envMap) &&
    !('SERVE_STATIC_WEB' in envMap);
  const rawPort = isLegacyV1EnvTemplate
    ? DEFAULT_BACKEND_PORT
    : Number(getConfigValue(envMap, 'PORT', String(DEFAULT_BACKEND_PORT)));
  const backendPort =
    Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
      ? rawPort
      : DEFAULT_BACKEND_PORT;

  const rawSqlitePath = getConfigValue(envMap, 'SQLITE_PATH', './data/meridian.db');
  const sqlitePath = path.isAbsolute(rawSqlitePath)
    ? rawSqlitePath
    : path.resolve(REPO_ROOT, rawSqlitePath);

  const envReadiness = checkV2EnvReadiness(envMap);
  const sqliteCheck = checkSqliteBackfill(sqlitePath);
  const builds = checkBuildArtifacts();

  printDiagnosticReport({
    nodeVersion,
    host,
    backendPort,
    sqlitePath,
    sqliteCheck,
    envReadiness,
    builds,
    mode,
  });

  if (checkOnly) {
    console.log('[quickstart] --check complete (all V2 runtime prerequisites verified).');
    return;
  }

  // Ensure @meridian/shared is compiled first
  if (!builds.sharedBuilt) {
    console.log('[quickstart] Building @meridian/shared contracts...');
    await runShellCommand('npm run build -w @meridian/shared');
  }

  if (mode === 'prod') {
    const currentBuilds = checkBuildArtifacts();
    if (!currentBuilds.backendBuilt) {
      console.log('[quickstart] Building @meridian/backend...');
      await runShellCommand('npm run build -w @meridian/backend');
    }
    if (!currentBuilds.webBuilt) {
      console.log('[quickstart] Building @meridian/web PWA...');
      await runShellCommand('npm run build -w @meridian/web');
    }
  }

  if (forceBackfill) {
    console.log('[quickstart] Running forced 5-year real Yahoo Finance OHLCV backfill...');
    await runBackfill({ force: true });
  } else if (!noBackfill && sqliteCheck.needed) {
    const shouldForce = sqliteCheck.syntheticRows > 0;
    console.log(`[quickstart] Backfill needed (${sqliteCheck.reason}); running 5Y Yahoo backfill...`);
    await runBackfill({ force: shouldForce });
  }

  if (mode === 'prod') {
    const busy = await isPortInUse(backendPort, host);
    if (busy) {
      throw new Error(
        `Port ${host}:${backendPort} is already in use. Stop the existing process before starting Meridian.`,
      );
    }

    const appUrl = `http://${host}:${backendPort}`;
    const healthUrl = `${appUrl}/api/health`;
    console.log(`[quickstart] Starting single-process Meridian V2 server on ${appUrl}...`);

    const child = spawn(
      process.execPath,
      ['--max-old-space-size=256', path.join(REPO_ROOT, 'apps', 'backend', 'dist', 'index.js')],
      {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOST: host,
          PORT: String(backendPort),
          SERVE_STATIC_WEB: 'true',
        },
      },
    );

    let childExited = false;
    const childExitPromise = new Promise((resolve) => {
      child.on('exit', (code, signal) => {
        childExited = true;
        resolve(code ?? (signal ? 0 : 1));
      });
    });

    let shuttingDown = false;
    const handleSignal = (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      try {
        child.kill(signal);
      } catch {
        // ignore
      }
    };
    process.on('SIGINT', () => handleSignal('SIGINT'));
    process.on('SIGTERM', () => handleSignal('SIGTERM'));

    const ready = await pollHttpReady(healthUrl, {
      timeoutMs: 30_000,
      isAborted: () => childExited || shuttingDown,
    });

    if (ready && openBrowser && !childExited && !shuttingDown) {
      launchBrowser(appUrl);
    }

    const exitCode = await childExitPromise;
    process.exit(exitCode);
  }

  // Development mode (--dev)
  const [backendBusy, webBusy] = await Promise.all([
    isPortInUse(backendPort, host),
    isPortInUse(WEB_DEV_PORT, '127.0.0.1'),
  ]);
  if (backendBusy || webBusy) {
    const busyList = [
      backendBusy ? `backend:${backendPort}` : null,
      webBusy ? `web:${WEB_DEV_PORT}` : null,
    ].filter(Boolean);
    throw new Error(
      `Port already in use (${busyList.join(', ')}). Stop the existing process before running quickstart.`,
    );
  }

  console.log(`[quickstart] Starting dev backend (:${backendPort}) and Vite web (:${WEB_DEV_PORT})...`);
  const child = spawn('npm run dev', {
    cwd: REPO_ROOT,
    shell: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      HOST: host,
      PORT: String(backendPort),
    },
  });

  let childExited = false;
  const childExitPromise = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      childExited = true;
      resolve(code ?? (signal ? 0 : 1));
    });
  });

  let shuttingDown = false;
  const handleSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  };
  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  const webUrl = `http://localhost:${WEB_DEV_PORT}`;
  const webReady = await pollHttpReady(`http://127.0.0.1:${WEB_DEV_PORT}`, {
    timeoutMs: 60_000,
    isAborted: () => childExited || shuttingDown,
  });

  if (webReady && openBrowser && !childExited && !shuttingDown) {
    launchBrowser(webUrl);
  }

  const finalCode = await childExitPromise;
  process.exit(finalCode);
}

main().catch((err) => {
  console.error('[quickstart] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
