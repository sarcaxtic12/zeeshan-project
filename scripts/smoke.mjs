#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_SMOKE_PORT = 4029;
const MIN_OHLCV_ROWS = 100_000;
const MIN_TICKER_SYMBOLS = 101;
const EXPECTED_PROJECTION_DISCLAIMER =
  'Projections are estimates, not financial advice.';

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

function resolveSqlitePath() {
  const envMap = parseEnvFile(path.join(REPO_ROOT, '.env'));
  const raw =
    process.env.SQLITE_PATH?.trim() ||
    envMap.SQLITE_PATH?.trim() ||
    './data/meridian.db';
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function isSharedBuilt() {
  return (
    fs.existsSync(path.join(REPO_ROOT, 'packages', 'shared', 'dist', 'src', 'index.js')) ||
    fs.existsSync(path.join(REPO_ROOT, 'packages', 'shared', 'dist', 'index.js'))
  );
}

function runCommand(commandLine) {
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
            `"${commandLine}" failed with ${
              code !== null ? `exit code ${code}` : `signal ${signal}`
            }`,
          ),
        );
      }
    });
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function inspectDatabase(sqlitePath) {
  if (!fs.existsSync(sqlitePath)) {
    return { exists: false, companies: 0, equities: 0, hasBenchmark: false, ohlcvRows: 0, ohlcvSymbols: 0, nvdaBars: 0, sp500Bars: 0 };
  }
  let db;
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true });
    const companiesRow = db
      .prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN is_benchmark = 0 THEN 1 ELSE 0 END) AS equities FROM companies')
      .get();
    const benchmarkRow = db
      .prepare("SELECT symbol FROM companies WHERE symbol = '^GSPC'")
      .get();
    const ohlcvRow = db
      .prepare('SELECT COUNT(*) AS rows, COUNT(DISTINCT symbol) AS symbols FROM ohlcv_daily')
      .get();
    const nvdaRow = db
      .prepare("SELECT COUNT(*) AS bars FROM ohlcv_daily WHERE symbol = 'NVDA'")
      .get();
    const sp500Row = db
      .prepare("SELECT COUNT(*) AS bars FROM ohlcv_daily WHERE symbol = '^GSPC'")
      .get();

    return {
      exists: true,
      companies: Number(companiesRow?.total ?? 0),
      equities: Number(companiesRow?.equities ?? 0),
      hasBenchmark: benchmarkRow?.symbol === '^GSPC',
      ohlcvRows: Number(ohlcvRow?.rows ?? 0),
      ohlcvSymbols: Number(ohlcvRow?.symbols ?? 0),
      nvdaBars: Number(nvdaRow?.bars ?? 0),
      sp500Bars: Number(sp500Row?.bars ?? 0),
    };
  } catch {
    return { exists: true, companies: 0, equities: 0, hasBenchmark: false, ohlcvRows: 0, ohlcvSymbols: 0, nvdaBars: 0, sp500Bars: 0 };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : DEFAULT_SMOKE_PORT;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function chooseBackendPort() {
  if (await isPortAvailable(DEFAULT_SMOKE_PORT)) {
    return DEFAULT_SMOKE_PORT;
  }
  return getFreePort();
}

async function fetchJson(url, init) {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let body = null;
  try {
    body = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Invalid JSON from ${url} (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  assert(
    res.ok,
    `${init?.method ?? 'GET'} ${url} failed with HTTP ${res.status}: ${JSON.stringify(body)}`,
  );
  return body;
}

async function waitForHealth(baseUrl, childState) {
  const deadline = Date.now() + 30_000;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    if (childState.exited) {
      throw new Error(
        `Backend exited early with code ${childState.code}:\n${childState.logs.join('')}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok === true) {
          return data;
        }
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Timed out waiting for ${baseUrl}/api/health (${lastError}). Logs:\n${childState.logs.join('')}`,
  );
}

async function createWsClient(url) {
  if (typeof globalThis.WebSocket === 'function') {
    return new globalThis.WebSocket(url);
  }
  const req = createRequire(import.meta.url);
  const { WebSocket } = req('ws');
  return new WebSocket(url);
}

async function probeWebSocket(wsUrl) {
  const ws = await createWsClient(wsUrl);
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawWelcome = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`WebSocket probe timed out (${wsUrl})`));
      }
    }, 10_000);

    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve();
    };

    const onOpen = () => {
      try {
        ws.send(JSON.stringify({ type: 'subscribe', symbols: ['NVDA'] }));
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    };

    const onMessage = (event) => {
      try {
        const raw = typeof event === 'object' && event !== null && 'data' in event ? event.data : event;
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'heartbeat') {
          if (!sawWelcome) {
            sawWelcome = true;
            // Expect either the welcome heartbeat or ping response; once we get a heartbeat after open, pass cleanly.
            finish(null);
          }
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    };

    const onError = (err) => {
      finish(
        err instanceof Error
          ? err
          : new Error(`WebSocket connection error on ${wsUrl}`),
      );
    };

    if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('error', onError);
    } else {
      ws.on('open', onOpen);
      ws.on('message', onMessage);
      ws.on('error', onError);
    }
  });
}

async function stopChildProcess(child, childState) {
  if (!child || childState.exited) {
    return;
  }

  await new Promise((resolve) => {
    const done = () => resolve();
    child.once('exit', done);
    try {
      child.kill('SIGTERM');
    } catch {
      resolve();
      return;
    }

    setTimeout(() => {
      if (childState.exited) {
        resolve();
        return;
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn(`taskkill /PID ${child.pid} /T /F`, {
          shell: true,
          stdio: 'ignore',
        });
        killer.on('exit', () => resolve());
        killer.on('error', () => resolve());
      } else {
        setTimeout(resolve, 500);
      }
    }, 3000).unref();
  });
}

function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('Usage: node scripts/smoke.mjs (or npm run smoke)');
    return;
  }

  const suiteStart = performance.now();
  const steps = [];

  async function runStep(name, fn) {
    console.log(`\n=== [SMOKE ${steps.length + 1}/5] ${name} ===`);
    const start = performance.now();
    try {
      const detail = await fn();
      const durationMs = performance.now() - start;
      steps.push({ name, ok: true, durationMs, detail: detail ?? 'passed' });
      console.log(`PASS (${formatMs(durationMs)}): ${detail ?? name}`);
    } catch (err) {
      const durationMs = performance.now() - start;
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name, ok: false, durationMs, detail: message });
      console.error(`FAIL (${formatMs(durationMs)}): ${message}`);
      throw err;
    }
  }

  try {
    await runStep('Workspace Typecheck (shared, backend, web, android)', async () => {
      if (!isSharedBuilt()) {
        console.log('[smoke] Building @meridian/shared before typecheck...');
        await runCommand('npm run build -w @meridian/shared');
      }
      await runCommand('npm run typecheck');
      return 'All 4 workspaces typechecked with 0 errors';
    });

    await runStep('Workspace Test Suites (shared, backend, web)', async () => {
      await runCommand('npm test');
      return 'All test suites passed';
    });

    await runStep('Web PWA Build & Manifest / Service Worker Verification', async () => {
      await runCommand('npm run build -w @meridian/web');
      const manifestPath = path.join(REPO_ROOT, 'apps', 'web', 'dist', 'manifest.webmanifest');
      const swPath = path.join(REPO_ROOT, 'apps', 'web', 'dist', 'sw.js');
      assert(fs.existsSync(manifestPath), `Missing PWA manifest at ${manifestPath}`);
      assert(fs.existsSync(swPath), `Missing PWA service worker at ${swPath}`);
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert(manifest?.short_name === 'Meridian', 'Invalid manifest.webmanifest short_name');
      assert(fs.statSync(swPath).size > 0, 'dist/sw.js is empty');
      return 'dist/manifest.webmanifest + dist/sw.js verified';
    });

    await runStep('SQLite 5-Year 100-Ticker + ^GSPC Database Verification', async () => {
      const sqlitePath = resolveSqlitePath();
      let stats = inspectDatabase(sqlitePath);
      if (
        !stats.exists ||
        stats.equities < 100 ||
        !stats.hasBenchmark ||
        stats.ohlcvRows < MIN_OHLCV_ROWS ||
        stats.ohlcvSymbols < MIN_TICKER_SYMBOLS
      ) {
        console.log('[smoke] SQLite database incomplete; running npm run backfill...');
        await runCommand('npm run backfill');
        stats = inspectDatabase(sqlitePath);
      }

      assert(stats.exists, `Database not found at ${sqlitePath}`);
      assert(stats.equities >= 100, `Expected >= 100 equities, found ${stats.equities}`);
      assert(stats.hasBenchmark, 'Missing ^GSPC benchmark in companies table');
      assert(
        stats.ohlcvRows >= MIN_OHLCV_ROWS,
        `Expected >= ${MIN_OHLCV_ROWS} OHLCV bars, found ${stats.ohlcvRows}`,
      );
      assert(
        stats.ohlcvSymbols >= MIN_TICKER_SYMBOLS,
        `Expected >= ${MIN_TICKER_SYMBOLS} OHLCV symbols, found ${stats.ohlcvSymbols}`,
      );
      assert(stats.nvdaBars >= 1250, `Expected >= 1250 NVDA bars, found ${stats.nvdaBars}`);
      assert(stats.sp500Bars >= 1250, `Expected >= 1250 ^GSPC bars, found ${stats.sp500Bars}`);

      return `${stats.equities} equities + ^GSPC, ${stats.ohlcvRows.toLocaleString()} OHLCV rows`;
    });

    await runStep('Live Backend Boot, REST API Probe & WebSocket Check', async () => {
      await runCommand('npm run build -w @meridian/backend');
      const port = await chooseBackendPort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const wsUrl = `ws://127.0.0.1:${port}/ws`;
      const backendEntry = path.join(REPO_ROOT, 'apps', 'backend', 'dist', 'index.js');
      assert(fs.existsSync(backendEntry), `Missing built backend entry at ${backendEntry}`);

      const childState = { exited: false, code: null, logs: [] };
      const child = spawn(process.execPath, [backendEntry], {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PORT: String(port),
          NODE_ENV: 'test',
        },
      });

      const captureLog = (chunk) => {
        childState.logs.push(chunk.toString('utf8'));
        if (childState.logs.length > 80) {
          childState.logs.shift();
        }
      };
      child.stdout?.on('data', captureLog);
      child.stderr?.on('data', captureLog);
      child.on('exit', (code) => {
        childState.exited = true;
        childState.code = code;
      });

      try {
        const health = await waitForHealth(baseUrl, childState);
        assert(health?.ok === true, '/api/health ok !== true');
        assert(health?.service === 'meridian-backend', 'Unexpected /api/health service name');

        const status = await fetchJson(`${baseUrl}/api/market/status`);
        assert(typeof status?.session === 'string' && status.session.length > 0, '/api/market/status missing session');
        assert(typeof status?.isTradingDay === 'boolean', '/api/market/status missing isTradingDay');

        const fx = await fetchJson(`${baseUrl}/api/market/fx`);
        assert(fx?.pair === 'USD/CAD' && Number.isFinite(fx?.rate) && fx.rate > 0, '/api/market/fx invalid');

        const tickers = await fetchJson(`${baseUrl}/api/market/tickers`);
        assert(Array.isArray(tickers?.quotes) && tickers.quotes.length >= 100, '/api/market/tickers < 100 quotes');

        const history = await fetchJson(`${baseUrl}/api/market/tickers/NVDA/history?range=5Y`);
        assert(history?.symbol === 'NVDA', '/api/market/tickers/NVDA/history symbol mismatch');
        assert(Array.isArray(history?.bars) && history.bars.length >= 1200, 'NVDA 5Y history < 1200 bars');

        const overview = await fetchJson(`${baseUrl}/api/market/overview`);
        assert(overview?.benchmark?.symbol === '^GSPC', '/api/market/overview missing ^GSPC benchmark');
        assert(Array.isArray(overview?.sectors) && overview.sectors.length > 0, '/api/market/overview missing sectors');
        assert(
          Array.isArray(overview?.gainers) && Array.isArray(overview?.losers),
          '/api/market/overview missing gainers/losers',
        );

        const news = await fetchJson(`${baseUrl}/api/news`);
        assert(Array.isArray(news?.clusters) && news.clusters.length > 0, '/api/news returned 0 clusters');

        const sentiment = await fetchJson(`${baseUrl}/api/sentiment/NVDA`);
        assert(sentiment?.symbol === 'NVDA', '/api/sentiment/NVDA symbol mismatch');
        assert(
          sentiment?.disclaimer === EXPECTED_PROJECTION_DISCLAIMER,
          '/api/sentiment/NVDA missing mandatory disclaimer',
        );

        const projections = await fetchJson(`${baseUrl}/api/projections/NVDA`);
        assert(projections?.symbol === 'NVDA', '/api/projections/NVDA symbol mismatch');
        assert(
          Array.isArray(projections?.shortTerm?.points) && projections.shortTerm.points.length > 0,
          'Missing shortTerm trajectory points',
        );
        assert(
          Array.isArray(projections?.longTermBands) && projections.longTermBands.length > 0,
          'Missing longTermBands',
        );
        assert(
          typeof projections?.analystConsensus?.targetMeanUsd === 'number',
          'Missing analystConsensus targetMeanUsd',
        );
        assert(
          projections?.disclaimer === EXPECTED_PROJECTION_DISCLAIMER,
          '/api/projections/NVDA missing mandatory disclaimer',
        );

        const tickerSmartMoney = await fetchJson(`${baseUrl}/api/smart-money/tickers/NVDA`);
        assert(tickerSmartMoney?.symbol === 'NVDA', '/api/smart-money/tickers/NVDA symbol mismatch');
        assert(
          typeof tickerSmartMoney?.lagNotice === 'string' && tickerSmartMoney.lagNotice.includes('45 days'),
          '/api/smart-money/tickers/NVDA missing 45-day lagNotice',
        );

        const fundProfile = await fetchJson(`${baseUrl}/api/smart-money/funds/berkshire-hathaway`);
        assert(fundProfile?.id === 'berkshire-hathaway', 'Berkshire fund ID mismatch');
        assert(Array.isArray(fundProfile?.holdings) && fundProfile.holdings.length > 0, 'Berkshire holdings empty');
        assert(
          typeof fundProfile?.lagNotice === 'string' && fundProfile.lagNotice.includes('45 days'),
          'Berkshire missing 45-day lagNotice',
        );
        const uniqueSymbols = new Set(fundProfile.holdings.map((h) => h.symbol));
        assert(
          uniqueSymbols.size === fundProfile.holdings.length,
          `Duplicate symbols found in Berkshire holdings (${fundProfile.holdings.length} rows vs ${uniqueSymbols.size} unique)`,
        );

        const chatSuggestions = await fetchJson(`${baseUrl}/api/chat/suggestions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            screenContext: {
              route: '/stock/NVDA',
              activeSymbol: 'NVDA',
              chartRange: '5Y',
              primaryCurrency: 'USD',
            },
          }),
        });
        assert(
          Array.isArray(chatSuggestions?.suggestions) && chatSuggestions.suggestions.length > 0,
          '/api/chat/suggestions returned empty suggestions',
        );

        await probeWebSocket(wsUrl);

        return `12 REST endpoints + WS /ws verified on port ${port}`;
      } finally {
        await stopChildProcess(child, childState);
      }
    });
  } finally {
    const totalMs = performance.now() - suiteStart;
    const divider = '─'.repeat(72);
    console.log(`\n${divider}`);
    console.log('  MERIDIAN SMOKE SUITE SUMMARY');
    console.log(divider);
    for (const step of steps) {
      const tag = step.ok ? 'PASS' : 'FAIL';
      console.log(`  [${tag}] ${step.name} (${formatMs(step.durationMs)})`);
      console.log(`         ${step.detail}`);
    }
    const passedCount = steps.filter((s) => s.ok).length;
    console.log(divider);
    console.log(
      `  Result: ${passedCount}/${steps.length} steps passed in ${formatMs(totalMs)}`,
    );
    console.log(`${divider}\n`);
  }
}

main().catch(() => {
  process.exit(1);
});
