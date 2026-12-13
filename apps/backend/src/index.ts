import http, { type IncomingMessage } from 'node:http';
import { authorizeWebSocketUpgrade, createApp } from './app.js';
import { config } from './config.js';
import type { MarketSchedulerHandle } from './pipelines/market/scheduler.js';

async function main(): Promise<void> {
  const created = await createApp({ config });
  const server = http.createServer(created.app);
  let scheduler: MarketSchedulerHandle | null = null;
  let shuttingDown = false;

  server.on('upgrade', (req, socket, head) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        const auth = await authorizeWebSocketUpgrade(
          req,
          config,
          created.services.storage,
        );
        if (!auth.allowed) {
          const statusText =
            auth.statusCode === 401 ? 'Unauthorized' : 'Forbidden';
          socket.write(
            `HTTP/1.1 ${auth.statusCode} ${statusText}\r\nConnection: close\r\n\r\n`,
          );
          socket.destroy();
          return;
        }
        created.wss.handleUpgrade(req, socket, head, (ws) => {
          const upgradedReq = req as IncomingMessage & {
            meridianUserId?: string | null;
            meridianSessionHash?: string | null;
          };
          upgradedReq.meridianUserId = auth.user?.id ?? null;
          upgradedReq.meridianSessionHash = auth.sessionTokenHash ?? null;
          created.wss.emit('connection', ws, req);
        });
      } catch {
        socket.destroy();
      }
    })();
  });

  await new Promise<void>((resolve) => {
    server.listen(config.port, config.host, () => {
      console.log(
        `[meridian-backend] Meridian V2 listening on http://${config.host}:${config.port} (${config.nodeEnv})`,
      );
      if (config.publicBaseUrl) {
        console.log(
          `[meridian-backend] Public Tailscale/Base URL: ${config.publicBaseUrl}`,
        );
      }
      resolve();
    });
  });

  try {
    console.log(
      '[meridian-backend] bootstrapping Top 12 + tracked history, macro, news & SEC feeds...',
    );
    await created.bootstrap();
    scheduler = created.startSchedulers();
    console.log(
      `[meridian-backend] Adaptive 3-regime scheduler started (regime=${scheduler.getCurrentRegime()}).`,
    );
  } catch (err) {
    console.error('[meridian-backend] bootstrap error:', err);
  }

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[meridian-backend] received ${signal}, shutting down...`);
    const forceExitTimer = setTimeout(() => process.exit(1), 5000);
    forceExitTimer.unref();

    scheduler?.stop();
    await created.realtime.close().catch(() => {});

    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeIdleConnections?.();
    });

    await created.close();
    clearTimeout(forceExitTimer);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[meridian-backend] fatal startup error:', err);
  process.exit(1);
});
