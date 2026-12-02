import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'apps', 'web');
const distDir = path.join(webDir, 'dist');
const host = '127.0.0.1';
const port = Number(process.env.E2E_PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

async function serveFile(res, filePath) {
  const data = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${host}:${port}`);
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/index.html';
    const candidate = path.resolve(distDir, `.${relPath}`);
    if (!candidate.startsWith(distDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        await serveFile(res, candidate);
        return;
      }
    } catch {
      // Fall back to SPA index.html for client-side routes without file extensions
    }

    if (!path.extname(relPath)) {
      await serveFile(res, path.join(distDir, 'index.html'));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500);
    res.end(err instanceof Error ? err.message : 'Internal Server Error');
  }
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, resolve);
});

const pwCli = path.join(rootDir, 'node_modules', '@playwright', 'test', 'cli.js');
const extraArgs = process.argv.slice(2);
const child = spawn(process.execPath, [pwCli, 'test', ...extraArgs], {
  cwd: webDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    E2E_EXTERNAL_SERVER: '1',
    E2E_BASE_URL: `http://${host}:${port}`,
  },
});

const cleanup = (code) => {
  server.close(() => {
    process.exit(code);
  });
  // Force exit if keep-alive sockets linger
  setTimeout(() => process.exit(code), 500).unref();
};

child.on('exit', (code, signal) => {
  cleanup(signal ? 1 : (code ?? 1));
});

child.on('error', (err) => {
  console.error(err);
  cleanup(1);
});
