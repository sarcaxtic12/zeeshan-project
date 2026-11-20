#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MIN_BACKFILL_ROWS = 100_000;
const DEFAULT_BACKEND_PORT = 4000;
const WEB_PORT = 5173;

function parseArgs(argv) {
  let openBrowser = false;
  let noBackfill = false;
  let showHelp = false;

  for (const arg of argv) {
    if (arg === '--open') {
      openBrowser = true;
    } else if (arg === '--no-backfill') {
      noBackfill = true;
    } else if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else {
      console.error(`[quickstart] Unknown option: ${arg}`);
      printUsage();
      process.exit(1);
    }
  }

  return { openBrowser, noBackfill, showHelp };
}

function printUsage() {
  console.log(`
Meridian Quickstart Launcher

Usage:
  node scripts/quickstart.mjs [options]
  npm run quickstart [-- --open] [-- --no-backfill]

Options:
  --open         Open http://localhost:5173 in your default browser once ready
  --no-backfill  Skip automatic 5-year SQLite OHLCV backfill check
  -h, --help     Show this help message
`.trim());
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

function getConfigValue(envMap, key) {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.trim().length > 0) {
    return fromProcess.trim();
  }
  const fromFile = envMap[key];
  return typeof fromFile === 'string' && fromFile.trim().length > 0
    ? fromFile.trim()
    : '';
}

function ensureEnvFile() {
  const envPath = path.join(REPO_ROOT, '.env');
  const examplePath = path.join(REPO_ROOT, '.env.example');
  if (fs.existsSync(envPath)) {
    return { created: false, envPath };
  }
  if (!fs.existsSync(examplePath)) {
    throw new Error(`Missing .env.example at ${examplePath}`);
  }
  fs.copyFileSync(examplePath, envPath);
  return { created: true, envPath };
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

function runShellCommand(commandLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, {
      cwd: REPO_ROOT,
      shell: true,
      stdio: 'inherit',
      env: process.env,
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

function checkSqliteBackfill(sqlitePath) {
  if (!fs.existsSync(sqlitePath)) {
    return { needed: true, rows: 0, reason: 'database file missing' };
  }
  let db;
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true });
    const row = db.prepare('SELECT COUNT(*) AS count FROM ohlcv_daily').get();
    const rows = Number(row?.count ?? 0);
    if (!Number.isFinite(rows) || rows < MIN_BACKFILL_ROWS) {
      return {
        needed: true,
        rows,
        reason: `ohlcv_daily has ${rows.toLocaleString()} rows (< ${MIN_BACKFILL_ROWS.toLocaleString()})`,
      };
    }
    return { needed: false, rows };
  } catch (err) {
    return {
      needed: true,
      rows: 0,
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

async function isPortInUse(port) {
  const tcpListening = await Promise.all([
    isPortListening(port, '127.0.0.1'),
    isPortListening(port, '::1'),
  ]);
  if (tcpListening.some(Boolean)) {
    return true;
  }

  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      resolve(err && typeof err === 'object' && err.code === 'EADDRINUSE');
    });
    server.once('listening', () => {
      server.close(() => resolve(false));
    });
    server.listen(port);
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

function printBanner({ webUrl, healthUrl, hasGeminiKey, backfillNote }) {
  const divider = '─'.repeat(66);
  const geminiStatus = hasGeminiKey
    ? 'Configured in .env (server-side Gemini AI streaming enabled)'
    : 'Not set in .env — running grounded local AI fallback (add GEMINI_API_KEY in .env for live Gemini)';

  console.log('');
  console.log(divider);
  console.log('  MERIDIAN IS READY');
  console.log(divider);
  console.log(`  Web App:         ${webUrl}`);
  console.log(`  Backend Health:  ${healthUrl}`);
  console.log(`  History Data:    ${backfillNote}`);
  console.log('  Quick Search:    Press Ctrl+K (or Cmd+K) anywhere in the app');
  console.log(`  AI Assistant:    ${geminiStatus}`);
  console.log('  Stop Servers:    Press Ctrl+C to shut down backend & web cleanly');
  console.log(divider);
  console.log('');
}

async function main() {
  const { openBrowser, noBackfill, showHelp } = parseArgs(process.argv.slice(2));
  if (showHelp) {
    printUsage();
    return;
  }

  console.log('[quickstart] Preparing Meridian workspace...');
  const { created: envCreated, envPath } = ensureEnvFile();
  if (envCreated) {
    console.log(`[quickstart] Created ${path.relative(REPO_ROOT, envPath)} from .env.example.`);
  } else {
    console.log('[quickstart] Using existing .env (preserved).');
  }

  const envMap = parseEnvFile(envPath);
  const rawPort = Number(getConfigValue(envMap, 'PORT') || DEFAULT_BACKEND_PORT);
  const backendPort =
    Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
      ? rawPort
      : DEFAULT_BACKEND_PORT;
  const databaseUrl = getConfigValue(envMap, 'DATABASE_URL');
  const rawSqlitePath = getConfigValue(envMap, 'SQLITE_PATH') || './data/meridian.db';
  const sqlitePath = path.isAbsolute(rawSqlitePath)
    ? rawSqlitePath
    : path.resolve(REPO_ROOT, rawSqlitePath);
  const hasGeminiKey = getConfigValue(envMap, 'GEMINI_API_KEY').length > 0;

  if (!isSharedBuiltAndFresh()) {
    console.log('[quickstart] Building @meridian/shared contracts...');
    await runShellCommand('npm run build -w @meridian/shared');
  } else {
    console.log('[quickstart] @meridian/shared build is up to date.');
  }

  let backfillNote = 'Skipped (--no-backfill)';
  if (!noBackfill) {
    if (databaseUrl) {
      backfillNote = 'Using DATABASE_URL (PostgreSQL/TimescaleDB)';
      console.log('[quickstart] DATABASE_URL set; skipping local SQLite check.');
    } else {
      const check = checkSqliteBackfill(sqlitePath);
      if (check.needed) {
        console.log(`[quickstart] Backfill needed (${check.reason}); running 5Y backfill...`);
        await runShellCommand('npm run backfill');
        const verified = checkSqliteBackfill(sqlitePath);
        backfillNote = `${verified.rows.toLocaleString()} OHLCV rows ready (${path.relative(REPO_ROOT, sqlitePath)})`;
      } else {
        backfillNote = `${check.rows.toLocaleString()} OHLCV rows ready (${path.relative(REPO_ROOT, sqlitePath)})`;
        console.log(`[quickstart] SQLite history ready (${check.rows.toLocaleString()} OHLCV rows).`);
      }
    }
  }

  const [backendBusy, webBusy] = await Promise.all([
    isPortInUse(backendPort),
    isPortInUse(WEB_PORT),
  ]);
  if (backendBusy || webBusy) {
    const busyList = [
      backendBusy ? `backend:${backendPort}` : null,
      webBusy ? `web:${WEB_PORT}` : null,
    ].filter(Boolean);
    throw new Error(
      `Port already in use (${busyList.join(', ')}). Stop the existing process before running quickstart.`,
    );
  }

  console.log(`[quickstart] Starting backend (:${backendPort}) and web (:${WEB_PORT})...`);
  const concurrentlyBin = path.join(
    REPO_ROOT,
    'node_modules',
    'concurrently',
    'dist',
    'bin',
    'concurrently.js',
  );
  const child = fs.existsSync(concurrentlyBin)
    ? spawn(
        process.execPath,
        [
          concurrentlyBin,
          '-k',
          '-n',
          'backend,web',
          '-c',
          'cyan,green',
          'npm run dev -w @meridian/backend',
          'npm run dev -w @meridian/web',
        ],
        {
          cwd: REPO_ROOT,
          stdio: 'inherit',
          env: process.env,
        },
      )
    : spawn(
        'npx concurrently -k -n backend,web -c cyan,green "npm run dev -w @meridian/backend" "npm run dev -w @meridian/web"',
        {
          cwd: REPO_ROOT,
          shell: true,
          stdio: 'inherit',
          env: process.env,
        },
      );

  let childExited = false;
  let exitCode = 0;

  const childExitPromise = new Promise((resolve) => {
    child.on('error', (err) => {
      console.error('[quickstart] Failed to start dev servers:', err);
      childExited = true;
      exitCode = 1;
      resolve(1);
    });
    child.on('exit', (code, signal) => {
      childExited = true;
      exitCode = code ?? (signal ? 0 : 1);
      resolve(exitCode);
    });
  });

  let shuttingDown = false;
  const handleSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[quickstart] Received ${signal}, stopping servers...`);
    try {
      child.kill(signal);
    } catch {
      // ignore if already exited
    }
    setTimeout(() => {
      if (!childExited) {
        process.exit(1);
      }
    }, 5000).unref();
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  const webLocalUrl = `http://127.0.0.1:${WEB_PORT}`;
  const healthLocalUrl = `http://127.0.0.1:${backendPort}/api/health`;
  const webReady = await pollHttpReady(webLocalUrl, {
    timeoutMs: 60_000,
    isAborted: () => childExited || shuttingDown,
  });

  if (!webReady) {
    if (!shuttingDown && !childExited) {
      console.error('[quickstart] Timed out waiting for Vite dev server on :5173.');
      child.kill('SIGTERM');
    }
    const code = await childExitPromise;
    process.exit(code || 1);
  }

  // Give backend a brief window to finish opening its port so initial page load succeeds immediately
  await pollHttpReady(healthLocalUrl, {
    timeoutMs: 8_000,
    isAborted: () => childExited || shuttingDown,
  });

  if (!childExited && !shuttingDown) {
    const publicWebUrl = `http://localhost:${WEB_PORT}`;
    const publicHealthUrl = `http://localhost:${backendPort}/api/health`;
    printBanner({
      webUrl: publicWebUrl,
      healthUrl: publicHealthUrl,
      hasGeminiKey,
      backfillNote,
    });
    if (openBrowser) {
      console.log(`[quickstart] Opening ${publicWebUrl} in default browser...`);
      launchBrowser(publicWebUrl);
    }
  }

  const finalCode = await childExitPromise;
  process.exit(finalCode);
}

main().catch((err) => {
  console.error('[quickstart] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
