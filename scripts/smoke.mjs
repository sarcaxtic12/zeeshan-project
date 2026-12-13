#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_SMOKE_PORT = 4109;

function isSharedBuilt() {
  return (
    fs.existsSync(
      path.join(REPO_ROOT, 'packages', 'shared', 'dist', 'src', 'index.js'),
    ) ||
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
      const port =
        typeof addr === 'object' && addr ? addr.port : DEFAULT_SMOKE_PORT;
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
    throw new Error(
      `Invalid JSON from ${url} (HTTP ${res.status}): ${text.slice(0, 200)}`,
    );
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
        const raw =
          typeof event === 'object' && event !== null && 'data' in event
            ? event.data
            : event;
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'heartbeat') {
          finish(null);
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

function inspectV2Tables(sqlitePath) {
  assert(fs.existsSync(sqlitePath), `SQLite DB not created at ${sqlitePath}`);
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => String(r.name));
    const required = [
      'users',
      'user_sessions',
      'activity_logs',
      'app_settings',
      'watchlist',
      'portfolio_positions',
      'custom_watch_topics',
      'news_triage_log',
      'alert_cooldowns',
      'noise_blocklist',
      'gemini_quota_usage',
      'macro_quotes',
      'sec_8k_events',
      'calendar_events',
      'feed_etag_cache',
    ];
    for (const t of required) {
      assert(tables.includes(t), `Missing V2 SQLite table: ${t}`);
    }
    const wlCount = Number(
      db.prepare('SELECT COUNT(*) AS c FROM watchlist').get()?.c ?? 0,
    );
    assert(wlCount >= 12, `Expected >= 12 seeded Top 12 watchlist rows, got ${wlCount}`);
    return { tablesCount: tables.length, watchlistCount: wlCount };
  } finally {
    db.close();
  }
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
    console.log(`\n=== [MERIDIAN V2 SMOKE ${steps.length + 1}/4] ${name} ===`);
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
    await runStep('Workspace Typecheck (shared, backend, web)', async () => {
      if (!isSharedBuilt()) {
        await runCommand('npm run build -w @meridian/shared');
      }
      await runCommand('npm run typecheck');
      return 'All 3 workspaces typechecked with 0 errors';
    });

    await runStep('Workspace Unit & Integration Tests', async () => {
      await runCommand('npm test');
      return 'All Vitest suites passed';
    });

    await runStep('Production Builds (shared, web PWA, backend)', async () => {
      await runCommand('npm run build');
      const webIndex = path.join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html');
      const backendEntry = path.join(
        REPO_ROOT,
        'apps',
        'backend',
        'dist',
        'index.js',
      );
      assert(fs.existsSync(webIndex), `Missing built PWA at ${webIndex}`);
      assert(
        fs.existsSync(backendEntry),
        `Missing built backend entry at ${backendEntry}`,
      );
      return 'apps/web/dist/index.html + apps/backend/dist/index.js verified';
    });

    await runStep(
      'Single-Process V2 Server Boot, Static PWA, REST API & WebSocket Check',
      async () => {
        const port = await chooseBackendPort();
        const baseUrl = `http://127.0.0.1:${port}`;
        const wsUrl = `ws://127.0.0.1:${port}/ws`;
        const backendEntry = path.join(
          REPO_ROOT,
          'apps',
          'backend',
          'dist',
          'index.js',
        );
        const tmpDb = path.join(
          os.tmpdir(),
          `meridian-v2-smoke-${Date.now()}.db`,
        );

        const childState = { exited: false, code: null, logs: [] };
        const child = spawn(process.execPath, [backendEntry], {
          cwd: REPO_ROOT,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            HOST: '127.0.0.1',
            PORT: String(port),
            SQLITE_PATH: tmpDb,
            SERVE_STATIC_WEB: 'true',
            SERVER_ACCESS_TOKEN: '',
            ADMIN_USERNAME: 'smoke_admin',
            ADMIN_SECRET: 'smoke-test-admin-secret',
            NODE_ENV: 'production',
          },
        });

        const captureLog = (chunk) => {
          childState.logs.push(chunk.toString('utf8'));
          if (childState.logs.length > 80) childState.logs.shift();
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
          assert(health?.dbOk === true, '/api/health dbOk !== true');

          // Static PWA single-process delivery
          const htmlRes = await fetch(`${baseUrl}/`, {
            signal: AbortSignal.timeout(10_000),
          });
          assert(htmlRes.ok, `GET / static PWA failed with HTTP ${htmlRes.status}`);
          const htmlText = await htmlRes.text();
          assert(
            htmlText.toLowerCase().includes('<!doctype html'),
            'GET / did not return SPA index.html',
          );

          // Server telemetry & Gemini quota
          const serverHealth = await fetchJson(`${baseUrl}/api/server/health`);
          assert(serverHealth?.ok === true, '/api/server/health ok !== true');
          assert(
            typeof serverHealth?.memoryRssBytes === 'number',
            '/api/server/health missing memoryRssBytes',
          );
          const quota = await fetchJson(`${baseUrl}/api/server/quota`);
          assert(
            typeof quota?.datePt === 'string' && quota.triageCapDaily > 0,
            '/api/server/quota invalid',
          );

          // Unlock status probe (direct loopback / LAN bypasses remote gate)
          const unlockStatus = await fetchJson(`${baseUrl}/api/unlock/status`);
          assert(
            unlockStatus?.gateEnabled === false &&
              unlockStatus?.unlocked === true &&
              unlockStatus?.accessContext === 'lan',
            `/api/unlock/status returned invalid payload: ${JSON.stringify(unlockStatus)}`,
          );

          // Waitlist auth + admin approval flow:
          // 1) register pending user -> me -> 403 ACCOUNT_PENDING on /api/settings
          const regRes = await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'smoke_tester' }),
            signal: AbortSignal.timeout(10_000),
          });
          assert(
            regRes.status === 201,
            `POST /api/auth/register expected 201, got ${regRes.status}`,
          );
          const regBody = await regRes.json();
          assert(
            regBody?.authenticated === true &&
              regBody?.user?.username === 'smoke_tester' &&
              regBody?.user?.status === 'pending' &&
              regBody?.user?.role === 'user',
            `POST /api/auth/register returned invalid payload: ${JSON.stringify(regBody)}`,
          );
          const smokeTesterId = regBody.user.id;
          const setCookieHeader = regRes.headers.get('set-cookie') ?? '';
          const sessionCookie = setCookieHeader.split(';')[0] ?? '';
          assert(
            sessionCookie.startsWith('meridian_session='),
            'POST /api/auth/register missing meridian_session Set-Cookie',
          );

          const meAuthed = await fetchJson(`${baseUrl}/api/auth/me`, {
            headers: { Cookie: sessionCookie },
          });
          assert(
            meAuthed?.authenticated === true &&
              meAuthed?.user?.username === 'smoke_tester' &&
              meAuthed?.user?.status === 'pending',
            'GET /api/auth/me with pending user cookie failed',
          );

          const pendingSettingsRes = await fetch(`${baseUrl}/api/settings`, {
            headers: { Cookie: sessionCookie },
            signal: AbortSignal.timeout(10_000),
          });
          assert(
            pendingSettingsRes.status === 403,
            `GET /api/settings with pending user expected 403, got ${pendingSettingsRes.status}`,
          );
          const pendingSettingsBody = await pendingSettingsRes.json();
          assert(
            pendingSettingsBody?.code === 'ACCOUNT_PENDING',
            `Expected ACCOUNT_PENDING code, got ${JSON.stringify(pendingSettingsBody)}`,
          );

          // 2) Admin login -> approve smoke_tester -> smoke_tester can access /api/settings -> check /api/admin/logs
          const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: 'smoke_admin',
              adminSecret: 'smoke-test-admin-secret',
            }),
            signal: AbortSignal.timeout(10_000),
          });
          assert(
            adminLoginRes.status === 200,
            `POST /api/auth/login (admin) expected 200, got ${adminLoginRes.status}`,
          );
          const adminLoginBody = await adminLoginRes.json();
          assert(
            adminLoginBody?.authenticated === true &&
              adminLoginBody?.user?.role === 'admin' &&
              adminLoginBody?.user?.status === 'approved',
            `Admin login returned invalid payload: ${JSON.stringify(adminLoginBody)}`,
          );
          const adminSetCookie = adminLoginRes.headers.get('set-cookie') ?? '';
          const adminCookie = adminSetCookie.split(';')[0] ?? '';
          assert(
            adminCookie.startsWith('meridian_session='),
            'Admin login missing meridian_session Set-Cookie',
          );

          const approveBody = await fetchJson(
            `${baseUrl}/api/admin/users/${encodeURIComponent(smokeTesterId)}/approve`,
            {
              method: 'POST',
              headers: { Cookie: adminCookie },
            },
          );
          assert(
            approveBody?.ok === true && approveBody?.user?.status === 'approved',
            `POST /api/admin/users/:id/approve failed: ${JSON.stringify(approveBody)}`,
          );

          const approvedSettings = await fetchJson(`${baseUrl}/api/settings`, {
            headers: { Cookie: sessionCookie },
          });
          assert(
            typeof approvedSettings?.primaryCurrency === 'string',
            'Approved smoke_tester /api/settings missing primaryCurrency',
          );

          const adminLogs = await fetchJson(`${baseUrl}/api/admin/logs?limit=50`, {
            headers: { Cookie: adminCookie },
          });
          assert(
            Array.isArray(adminLogs?.logs) && adminLogs.logs.length > 0,
            'GET /api/admin/logs returned no recorded activity logs',
          );
          const eventTypes = new Set(adminLogs.logs.map((entry) => entry?.eventType));
          assert(
            eventTypes.has('register') && eventTypes.has('admin_approve'),
            `GET /api/admin/logs missing expected events (got ${[...eventTypes].join(', ')})`,
          );

          // 3) Logout smoke_tester & admin, verify 204 + Clear-Site-Data + session revocation
          const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
            method: 'POST',
            headers: { Cookie: sessionCookie },
            signal: AbortSignal.timeout(15_000),
          });
          assert(
            logoutRes.status === 204,
            `POST /api/auth/logout expected HTTP 204, got ${logoutRes.status}`,
          );
          assert(
            (logoutRes.headers.get('clear-site-data') ?? '').includes('cookies'),
            'POST /api/auth/logout missing Clear-Site-Data header',
          );

          const meAfterLogout = await fetchJson(`${baseUrl}/api/auth/me`, {
            headers: { Cookie: sessionCookie },
          });
          assert(
            meAfterLogout?.authenticated === false && meAfterLogout?.user === null,
            'GET /api/auth/me after logout should be unauthenticated',
          );

          const adminLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
            method: 'POST',
            headers: { Cookie: adminCookie },
            signal: AbortSignal.timeout(15_000),
          });
          assert(
            adminLogoutRes.status === 204,
            `Admin POST /api/auth/logout expected HTTP 204, got ${adminLogoutRes.status}`,
          );

          // Single-owner settings, watchlist, portfolio, topics, blocklist
          const settings = await fetchJson(`${baseUrl}/api/settings`);
          assert(
            typeof settings?.primaryCurrency === 'string',
            '/api/settings missing primaryCurrency',
          );

          const watchlist = await fetchJson(`${baseUrl}/api/watchlist`);
          const wlItems = Array.isArray(watchlist)
            ? watchlist
            : watchlist?.items ?? [];
          assert(
            wlItems.length >= 12,
            `/api/watchlist expected >= 12 Top 12 items, got ${wlItems.length}`,
          );

          const portfolio = await fetchJson(`${baseUrl}/api/portfolio`);
          assert(
            Array.isArray(portfolio?.positions),
            '/api/portfolio missing positions array',
          );

          // Macro, Calendar, Triage, Smart Money 8-K, Entity Search
          const macro = await fetchJson(`${baseUrl}/api/macro`);
          assert(
            typeof macro?.provenance === 'string',
            '/api/macro missing provenance',
          );

          const calendar = await fetchJson(`${baseUrl}/api/calendar?daysAhead=180`);
          assert(
            Array.isArray(calendar?.events) && calendar.events.length > 0,
            '/api/calendar returned 0 macro events',
          );

          const triage = await fetchJson(`${baseUrl}/api/triage/feed`);
          assert(Array.isArray(triage?.items), '/api/triage/feed missing items');

          const sec8k = await fetchJson(`${baseUrl}/api/smart-money/8k`);
          assert(Array.isArray(sec8k?.events), '/api/smart-money/8k missing events');

          const search = await fetchJson(`${baseUrl}/api/search?q=Jensen`);
          assert(
            Array.isArray(search?.executives) && search.executives.length > 0,
            '/api/search?q=Jensen missing executive matches',
          );

          // Verify V1 dead routes are genuinely gone (404)
          const deadProj = await fetch(`${baseUrl}/api/projections/NVDA`);
          assert(deadProj.status === 404, 'Removed /api/projections should 404');
          const deadCong = await fetch(`${baseUrl}/api/smart-money/congress`);
          assert(
            deadCong.status === 404,
            'Removed /api/smart-money/congress should 404',
          );

          await probeWebSocket(wsUrl);
          const dbInfo = inspectV2Tables(tmpDb);

          return `Single-process PWA + 12 V2 API endpoints + WS /ws + ${dbInfo.tablesCount} SQLite tables verified on 127.0.0.1:${port}`;
        } finally {
          await stopChildProcess(child, childState);
          for (const suffix of ['', '-wal', '-shm']) {
            try {
              fs.unlinkSync(`${tmpDb}${suffix}`);
            } catch {
              // ignore cleanup errors
            }
          }
        }
      },
    );
  } finally {
    const totalMs = performance.now() - suiteStart;
    const divider = '─'.repeat(72);
    console.log(`\n${divider}`);
    console.log('  MERIDIAN V2 SMOKE SUITE SUMMARY');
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
