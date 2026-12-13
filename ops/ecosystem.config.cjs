/**
 * Meridian V2 — Optional PM2 Ecosystem Configuration
 *
 * Runs Meridian V2 as a single ultra-lean Node.js 22+ production process
 * serving the REST API, WebSocket hub, static PWA bundle (apps/web/dist),
 * adaptive market/news/SEC poller, and verification engine.
 *
 * NOTE: On Ubuntu Linux, `ops/meridian.service` (systemd) is preferred because
 * it enforces hard kernel cgroup caps (`MemoryMax=2G`, `CPUQuota=40%`,
 * `Nice=10`). Use this PM2 config if you already manage services via PM2.
 *
 * Usage:
 *   npm run build
 *   pm2 start ops/ecosystem.config.cjs
 *   pm2 save
 *   pm2 logs meridian
 */

'use strict';

const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');

module.exports = {
  apps: [
    {
      name: 'meridian',
      cwd: REPO_ROOT,
      script: './apps/backend/dist/index.js',
      // Strictly single-process: SQLite WAL writer, ONNX singleton, and
      // adaptive schedulers must NOT run in PM2 cluster mode.
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '2G',
      node_args: '--max-old-space-size=768',
      min_uptime: '15s',
      max_restarts: 10,
      exp_backoff_restart_delay: 2000,
      kill_timeout: 10000,
      listen_timeout: 15000,
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 4100,
        SERVE_STATIC_WEB: 'true',
        NODE_OPTIONS: '--max-old-space-size=768',
        ORT_DISABLE_TELEMETRY: '1',
      },
    },
  ],
};
