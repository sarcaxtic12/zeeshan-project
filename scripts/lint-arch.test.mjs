import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  applyBaseline,
  scanBackendDirectProcessEnv,
  scanBackendRouteAdapterImports,
  scanDynamicRegExp,
  scanSecretsAndHostPaths,
  scanWebCrossFeatureDeepImports,
} from './lint-arch.mjs';
import {
  classifyBumpLevel,
  formatGithubOutput,
} from './auto-version.mjs';
import {
  CRITICAL_DENIED_SERVICES,
  DEFAULT_FAN_CONTROL_BIN,
  getAllowedServiceUnits,
  handleCommand,
  isDeniedServiceUnit,
  resolveFanControlBinary,
  validateServiceControlRequest,
} from '../ops/meridian-host-helper.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

describe('scripts/lint-arch.mjs — two-sided rule tests', () => {
  it('Rule 1 (backend-route-no-adapter-import): fails on direct adapter imports, passes on service/pipeline imports', () => {
    const bad = scanBackendRouteAdapterImports(
      'apps/backend/src/routes/market.ts',
      [
        "import { fetchQuote } from '../adapters/market/yahoo.js';",
        "const edgar = await import('../adapters/sec/edgar.js');",
      ].join('\n'),
    );
    assert.equal(bad.length, 2);
    assert.equal(bad[0].rule, 'backend-route-no-adapter-import');
    assert.equal(bad[0].line, 1);
    assert.equal(bad[1].line, 2);

    const good = scanBackendRouteAdapterImports(
      'apps/backend/src/routes/market.ts',
      [
        "// import { fetchQuote } from '../adapters/market/yahoo.js';",
        "import { MarketService } from '../pipelines/market/service.js';",
        "import { OwnerStateService } from '../services/ownerStateService.js';",
      ].join('\n'),
    );
    assert.equal(good.length, 0);
  });

  it('Rule 2 (backend-no-direct-process-env): fails outside config.ts/index.ts, passes inside config.ts, index.ts, and tests', () => {
    const bad = scanBackendDirectProcessEnv(
      'apps/backend/src/routes/news.ts',
      'const key = process.env.FMP_API_KEY ?? process.env["ALT_KEY"];',
    );
    assert.equal(bad.length, 2);
    assert.equal(bad[0].rule, 'backend-no-direct-process-env');

    assert.equal(
      scanBackendDirectProcessEnv(
        'apps/backend/src/config.ts',
        'export const port = process.env.PORT;',
      ).length,
      0,
    );
    assert.equal(
      scanBackendDirectProcessEnv(
        'apps/backend/src/index.ts',
        'export const env = process.env.NODE_ENV;',
      ).length,
      0,
    );
    assert.equal(
      scanBackendDirectProcessEnv(
        'apps/backend/src/routes/news.test.ts',
        'process.env.FMP_API_KEY = "test";',
      ).length,
      0,
    );
    assert.equal(
      scanBackendDirectProcessEnv(
        'apps/backend/src/routes/news.ts',
        '// Never use process.env.FMP_API_KEY directly\nconst key = config.fmpApiKey;',
      ).length,
      0,
    );
  });

  it('Rule 3 (backend-no-dynamic-regexp): fails on dynamic new RegExp, passes on static literals and utils/safeRegex.ts', () => {
    const bad = scanDynamicRegExp(
      'apps/backend/src/pipelines/news/triage/dedup.ts',
      [
        'const a = new RegExp(userPattern, "i");',
        'const b = new RegExp(`^${prefix}$`, "i");',
        'const c = new RegExp("foo" + bar);',
      ].join('\n'),
    );
    assert.equal(bad.length, 3);
    assert.equal(bad[0].rule, 'backend-no-dynamic-regexp');

    const badRoute = scanDynamicRegExp(
      'apps/backend/src/routes/owner.ts',
      'new RegExp(parsed.data.pattern, "i");',
    );
    assert.equal(badRoute.length, 1);

    const good = scanDynamicRegExp(
      'apps/backend/src/pipelines/news/triage/dedup.ts',
      [
        'const staticSingle = new RegExp("^[a-z0-9]+$", "i");',
        'const staticTemplate = new RegExp(`^meridian$`, "i");',
        '// new RegExp(commentedOut, "i")',
      ].join('\n'),
    );
    assert.equal(good.length, 0);

    const allowedSafeRegex = scanDynamicRegExp(
      'apps/backend/src/utils/safeRegex.ts',
      'export function compileSafeRegex(p: string) { return new RegExp(p, "i"); }',
    );
    assert.equal(allowedSafeRegex.length, 0);
  });

  it('Rule 4 (web-no-cross-feature-deep-import): blocks deep feature imports from components/ and hooks/, allows barrels', () => {
    const badFromComponents = scanWebCrossFeatureDeepImports(
      'apps/web/src/components/layout/AppShell.tsx',
      "import { NewsCard } from '../../features/news/NewsCard';",
    );
    assert.equal(badFromComponents.length, 1);
    assert.equal(badFromComponents[0].rule, 'web-no-cross-feature-deep-import');

    const badFromHooks = scanWebCrossFeatureDeepImports(
      'apps/web/src/hooks/usePortfolioSummary.ts',
      "import { computeHoldings } from '../features/portfolio/helpers';",
    );
    assert.equal(badFromHooks.length, 1);

    const badCrossFeature = scanWebCrossFeatureDeepImports(
      'apps/web/src/features/home/HomePage.tsx',
      "import { NewsCard } from '../news/NewsCard';",
    );
    assert.equal(badCrossFeature.length, 1);

    const goodBarrelsAndLocal = [
      ...scanWebCrossFeatureDeepImports(
        'apps/web/src/components/layout/AppShell.tsx',
        "import { NewsPage } from '../../features/news';\nimport { HomePage } from '../../features/home/index';",
      ),
      ...scanWebCrossFeatureDeepImports(
        'apps/web/src/hooks/usePortfolioSummary.ts',
        "import { PortfolioPage } from '../features/portfolio';",
      ),
      ...scanWebCrossFeatureDeepImports(
        'apps/web/src/features/home/HomePage.tsx',
        "import { HomeCard } from './HomeCard';\nimport { NewsPage } from '../news';",
      ),
    ];
    assert.equal(goodBarrelsAndLocal.length, 0);
  });

  it('Rule 5 (no-hardcoded-secret & no-hardcoded-home-path): flags secrets & /home/<user>/ paths, allows placeholders/env vars', () => {
    const fakeGoogleKey = ['AIza', 'SyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q'].join('');
    const fakePem = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    const fakeDiscord = [
      'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA1Ng',
      'AbCdEf',
      '1234567890abcdef1234567890abcd',
    ].join('.');
    const fakeHomePath = ['/ho', 'me/alice/secret-bin'].join('');

    const bad = scanSecretsAndHostPaths(
      'ops/example.sh',
      [
        `GEMINI_API_KEY="${fakeGoogleKey}"`,
        fakePem,
        `DISCORD_BOT_TOKEN="${fakeDiscord}"`,
        `BIN="${fakeHomePath}"`,
      ].join('\n'),
    );
    assert.equal(bad.length, 4);
    assert.deepEqual(
      bad.map((v) => v.rule),
      [
        'no-hardcoded-secret',
        'no-hardcoded-secret',
        'no-hardcoded-secret',
        'no-hardcoded-home-path',
      ],
    );

    const good = scanSecretsAndHostPaths(
      'ops/example.sh',
      [
        'GEMINI_API_KEY="${GEMINI_API_KEY}"',
        '# Example: /home/<your-user>/meridian',
        'if [[ "${NODE_REAL}" == /home/* ]]; then exit 1; fi',
        'USER_DIR="/home/${USER}/app"',
        'BIN="/usr/local/bin/dell-bios-fan-control"',
      ].join('\n'),
    );
    assert.equal(good.length, 0);
  });

  it('Ratchet baseline suppresses recorded counts, fails on new additions, and reports stale entries', () => {
    const baseline = {
      version: 1,
      entries: [
        {
          rule: 'backend-no-direct-process-env',
          file: 'apps/backend/src/services/hostHealthService.ts',
          token: 'process.env.MERIDIAN_HOST_HELPER_SOCKET',
          count: 1,
        },
      ],
    };

    const exact = applyBaseline(
      [
        {
          rule: 'backend-no-direct-process-env',
          file: 'apps/backend/src/services/hostHealthService.ts',
          line: 146,
          token: 'process.env.MERIDIAN_HOST_HELPER_SOCKET',
          message: 'fix',
        },
      ],
      baseline,
    );
    assert.equal(exact.active.length, 0);
    assert.equal(exact.baselined.length, 1);
    assert.equal(exact.staleBaselineCount, 0);

    const regressed = applyBaseline(
      [
        {
          rule: 'backend-no-direct-process-env',
          file: 'apps/backend/src/services/hostHealthService.ts',
          line: 146,
          token: 'process.env.MERIDIAN_HOST_HELPER_SOCKET',
          message: 'fix',
        },
        {
          rule: 'backend-no-direct-process-env',
          file: 'apps/backend/src/services/hostHealthService.ts',
          line: 200,
          token: 'process.env.MERIDIAN_HOST_HELPER_SOCKET',
          message: 'fix',
        },
      ],
      baseline,
    );
    assert.equal(regressed.active.length, 1);
    assert.equal(regressed.baselined.length, 1);

    const resolved = applyBaseline([], baseline);
    assert.equal(resolved.active.length, 0);
    assert.equal(resolved.staleBaselineCount, 1);
  });
});

describe('ops/meridian-host-helper.mjs — ARCH-01 hardening tests', () => {
  it('allows meridian.service by default and blocks unlisted services', () => {
    const allowedDefault = getAllowedServiceUnits('');
    assert.deepEqual(Array.from(allowedDefault), ['meridian.service']);

    const ok = validateServiceControlRequest('meridian.service', 'restart', '');
    assert.equal(ok.ok, true);

    const unlisted = validateServiceControlRequest('devbot.service', 'restart', '');
    assert.equal(unlisted.ok, false);
    assert.match(unlisted.message, /not in the host-helper allowlist/i);
  });

  it('extends allowlist via MERIDIAN_ALLOWED_SERVICES while strictly enforcing critical labserver denylist', () => {
    const envWithCritical = [
      'devbot.service',
      'sshd.service',
      'ssh.service',
      'pihole-FTL.service',
      'tailscaled.service',
      'meridian-host-helper.service',
      'NetworkManager.service',
      'networking.service',
      'docker.service',
      'smbd.service',
      'systemd-journald.service',
      'systemd-resolved.service',
      'SSHD.service',
      'not-a-unit',
    ].join(',');

    const allowed = getAllowedServiceUnits(envWithCritical);
    assert.equal(allowed.has('meridian.service'), true);
    assert.equal(allowed.has('devbot.service'), true);

    for (const denied of [
      ...CRITICAL_DENIED_SERVICES,
      'systemd-journald.service',
      'systemd-networkd.service',
      'SSHD.service',
    ]) {
      assert.equal(isDeniedServiceUnit(denied), true, `${denied} must be denied`);
      assert.equal(allowed.has(denied), false, `${denied} must never enter allowlist`);
      const res = validateServiceControlRequest(denied, 'stop', envWithCritical);
      assert.equal(res.ok, false);
      assert.match(res.message, /denylist/i);
    }

    const allowedCustom = validateServiceControlRequest(
      'devbot.service',
      'restart',
      envWithCritical,
    );
    assert.equal(allowedCustom.ok, true);
  });

  it('handleCommand rejects denied/unlisted service_control requests and invalid ops', async () => {
    const deniedRes = await handleCommand(
      { action: 'service_control', unit: 'pihole-FTL.service', op: 'stop' },
      { allowedServicesEnv: 'pihole-FTL.service,devbot.service' },
    );
    assert.equal(deniedRes.ok, false);
    assert.match(deniedRes.message, /denylist/i);

    const unlistedRes = await handleCommand(
      { action: 'service_control', unit: 'nginx.service', op: 'restart' },
      { allowedServicesEnv: '' },
    );
    assert.equal(unlistedRes.ok, false);
    assert.match(unlistedRes.message, /allowlist/i);

    const badOp = await handleCommand(
      { action: 'service_control', unit: 'meridian.service', op: 'mask' },
      { allowedServicesEnv: '' },
    );
    assert.equal(badOp.ok, false);
    assert.match(badOp.message, /Invalid operation/i);
  });

  it('resolveFanControlBinary accepts only root-owned non-group/world-writable /usr/local/bin/dell-bios-fan-control', () => {
    const valid = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      statSync: () => ({ isFile: () => true, isSymbolicLink: () => false, uid: 0, mode: 0o100755 }),
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.path, DEFAULT_FAN_CONTROL_BIN);

    const badPath = resolveFanControlBinary({
      binPath: '/usr/bin/dell-bios-fan-control',
      statSync: () => ({ isFile: () => true, uid: 0, mode: 0o100755 }),
    });
    assert.equal(badPath.ok, false);

    const nonRoot = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      statSync: () => ({ isFile: () => true, uid: 1000, mode: 0o100755 }),
    });
    assert.equal(nonRoot.ok, false);
    assert.match(nonRoot.message, /owned by root/i);

    const groupWritable = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      statSync: () => ({ isFile: () => true, uid: 0, mode: 0o100775 }),
    });
    assert.equal(groupWritable.ok, false);
    assert.match(groupWritable.message, /group- or world-writable/i);

    const worldWritable = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      statSync: () => ({ isFile: () => true, uid: 0, mode: 0o100757 }),
    });
    assert.equal(worldWritable.ok, false);

    const nonRootSymlink = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      lstatSync: () => ({ isSymbolicLink: () => true, uid: 1000 }),
      statSync: () => ({ isFile: () => true, uid: 0, mode: 0o100755 }),
    });
    assert.equal(nonRootSymlink.ok, false);
    assert.match(nonRootSymlink.message, /symlink/i);

    const missing = resolveFanControlBinary({
      binPath: DEFAULT_FAN_CONTROL_BIN,
      statSync: () => {
        const err = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      },
    });
    assert.equal(missing.ok, false);
    assert.match(missing.message, /not installed safely as root/i);
  });

  it('handleCommand fan action fails safely when fan binary is missing or non-root', async () => {
    const res = await handleCommand(
      { action: 'fan', level: 'auto' },
      {
        fanBinaryOptions: {
          statSync: () => ({ isFile: () => true, uid: 1000, mode: 0o100755 }),
        },
      },
    );
    assert.equal(res.ok, false);
    assert.match(res.message, /owned by root/i);
  });
});

describe('scripts/auto-version.mjs & ops/meridian-install-unit.sh hardening', () => {
  it('auto-version classifies new files under apps/web/src/features/ as minor', () => {
    const res = classifyBumpLevel({
      commits: [{ subject: 'add scanner module' }],
      filesChanged: 1,
      linesChanged: 40,
      addedFiles: ['apps/web/src/features/scanner/ScannerPage.tsx'],
    });
    assert.equal(res.level, 'minor');
  });

  it('auto-version GITHUB_OUTPUT uses a randomized hex delimiter immune to EOF injection', () => {
    const baseResult = {
      previousVersion: '4.3.0',
      version: '4.3.1',
      tag: 'v4.3.1',
      bump: 'patch',
      forceUpdate: false,
      minSupportedVersion: '4.0.0',
      reason: 'test',
      buildSha: 'abc1234',
    };
    const out1 = formatGithubOutput(baseResult, '### Fixes\nEOF\necho pwned');
    const out2 = formatGithubOutput(baseResult, '### Fixes\nEOF\necho pwned');
    const match1 = /notes<<(EOF_[0-9a-f]{24})\n/.exec(out1);
    const match2 = /notes<<(EOF_[0-9a-f]{24})\n/.exec(out2);
    assert.ok(match1, 'expected random 24-hex delimiter');
    assert.ok(match2, 'expected random 24-hex delimiter');
    assert.notEqual(match1[1], match2[1]);
    assert.ok(out1.endsWith(`\n${match1[1]}\n`));
  });

  it('ops/meridian-install-unit.sh --validate-only accepts real ops/meridian.service and rejects hostile templates', () => {
    const scriptPath = path.join(REPO_ROOT, 'ops', 'meridian-install-unit.sh');
    const realUnitPath = path.join(REPO_ROOT, 'ops', 'meridian.service');

    const okOut = execFileSync(
      'bash',
      [scriptPath, realUnitPath, '--validate-only'],
      { encoding: 'utf8' },
    );
    assert.match(okOut, /Validation passed/);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-unit-test-'));
    try {
      const opsDir = path.join(tmpRoot, 'ops');
      fs.mkdirSync(opsDir, { recursive: true });
      const realContent = fs.readFileSync(realUnitPath, 'utf8');

      // 1. Wrong path name must fail
      const wrongPath = path.join(tmpRoot, 'evil.service');
      fs.writeFileSync(wrongPath, realContent, 'utf8');
      assert.throws(() =>
        execFileSync('bash', [scriptPath, wrongPath, '--validate-only'], {
          stdio: 'pipe',
        }),
      );

      // 2. User=root must fail
      const rootUnit = path.join(opsDir, 'meridian.service');
      fs.writeFileSync(
        rootUnit,
        realContent.replace(/^User=meridian$/m, 'User=root'),
        'utf8',
      );
      assert.throws(() =>
        execFileSync('bash', [scriptPath, rootUnit, '--validate-only'], {
          stdio: 'pipe',
        }),
      );

      // 3. Missing NoNewPrivileges=true must fail
      fs.writeFileSync(
        rootUnit,
        realContent.replace(/^NoNewPrivileges=true$/m, 'NoNewPrivileges=false'),
        'utf8',
      );
      assert.throws(() =>
        execFileSync('bash', [scriptPath, rootUnit, '--validate-only'], {
          stdio: 'pipe',
        }),
      );

      // 4. Missing MemoryMax=350M must fail
      fs.writeFileSync(
        rootUnit,
        realContent.replace(/^MemoryMax=350M$/m, 'MemoryMax=2G'),
        'utf8',
      );
      assert.throws(() =>
        execFileSync('bash', [scriptPath, rootUnit, '--validate-only'], {
          stdio: 'pipe',
        }),
      );

      // 5. Injected ExecStartPre= must fail
      fs.writeFileSync(
        rootUnit,
        `${realContent}\nExecStartPre=/bin/sh -c id\n`,
        'utf8',
      );
      assert.throws(() =>
        execFileSync('bash', [scriptPath, rootUnit, '--validate-only'], {
          stdio: 'pipe',
        }),
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
