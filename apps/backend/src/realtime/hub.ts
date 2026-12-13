import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Request, Response } from 'express';
import { WebSocket, type WebSocketServer } from 'ws';
import type {
  UserAccount,
  WsClientMessage,
  WsServerMessage,
} from '@meridian/shared';
import type { CacheAdapter, RealtimeHub } from '../types/container.js';

import { DEFAULT_USER_ID } from '../storage/sqlite.js';

const HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_REVALIDATION_INTERVAL_MS = 30 * 60 * 1000;
const REALTIME_PUBSUB_CHANNEL = 'meridian:realtime';
const SSE_SESSION_REVOKED_FRAME =
  'event: session_revoked\ndata: {"reason":"session_revoked"}\n\n';
export const MAX_WS_CLIENTS = 64;
export const MAX_SSE_CLIENTS = 64;
export const MAX_SUBSCRIPTIONS_PER_CLIENT = 256;
export const MAX_WS_BUFFERED_BYTES = 1_048_576;

interface WsClientMeta {
  ws: WebSocket;
  userId: string | null;
  sessionTokenHash: string | null;
  subscriptions: Set<string>;
  isAlive: boolean;
}

interface SseClientMeta {
  id: string;
  userId: string | null;
  sessionTokenHash: string | null;
  res: Response;
  subscriptions: Set<string>;
}

interface PubSubEnvelope {
  originId: string;
  target:
    | { kind: 'all' }
    | { kind: 'symbol'; symbol: string }
    | { kind: 'user'; userId: string };
  message: WsServerMessage;
}

export interface RealtimeHubOptions {
  storage?: {
    getSessionUser(tokenHash: string): Promise<UserAccount | null>;
  };
  revalidationIntervalMs?: number;
}

export interface RealtimeHubController extends RealtimeHub {
  handleSse(req: Request, res: Response): void;
  disconnectUser(userId: string): number;
  disconnectSession(tokenHash: string): number;
  revalidateActiveSessions(): Promise<number>;
  close(): Promise<void>;
}

function parseSymbolsList(raw: string | null | undefined): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  for (const part of raw.split(',')) {
    if (result.size >= MAX_SUBSCRIPTIONS_PER_CLIENT) break;
    const clean = part.trim().toUpperCase();
    if (clean.length > 0) {
      result.add(clean);
    }
  }
  return result;
}

function matchesTargetUser(
  clientUserId: string | null,
  targetUserId: string,
): boolean {
  if (!targetUserId) return false;
  if (clientUserId === targetUserId) return true;
  // Unauthenticated direct-LAN clients have userId === null and represent DEFAULT_USER_ID
  return targetUserId === DEFAULT_USER_ID && clientUserId === null;
}

function filterMessageForSubscriptions(
  message: WsServerMessage,
  subscriptions: Set<string>,
): WsServerMessage | null {
  if (subscriptions.size === 0) {
    return message;
  }
  if (message.type === 'quote') {
    const filteredQuotes = message.data.filter((q) =>
      subscriptions.has(q.symbol.toUpperCase()),
    );
    if (filteredQuotes.length === 0) {
      return null;
    }
    return {
      ...message,
      data: filteredQuotes,
    };
  }
  if (message.type === 'news') {
    const matchingTickers = message.tickers.filter((t) =>
      subscriptions.has(t.toUpperCase()),
    );
    if (matchingTickers.length === 0 && message.tickers.length > 0) {
      return null;
    }
  }
  return message;
}

export function createRealtimeHub(
  wss: WebSocketServer,
  cache?: CacheAdapter,
  options?: RealtimeHubOptions,
): RealtimeHubController {
  const instanceId = crypto.randomUUID();
  const wsClients = new Map<WebSocket, WsClientMeta>();
  const sseClients = new Map<string, SseClientMeta>();
  let unsubPubSub: (() => Promise<void>) | null = null;

  const safeWsSend = (meta: WsClientMeta, serialized: string): void => {
    if (meta.ws.readyState !== WebSocket.OPEN) return;
    if (meta.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
      wsClients.delete(meta.ws);
      try {
        meta.ws.close(1008, 'Slow consumer backpressure');
      } catch {
        try {
          meta.ws.terminate();
        } catch {
          // Ignore close errors
        }
      }
      return;
    }
    try {
      meta.ws.send(serialized);
    } catch {
      wsClients.delete(meta.ws);
    }
  };

  const dispatchLocalAll = (message: WsServerMessage): void => {
    for (const meta of Array.from(wsClients.values())) {
      if (meta.ws.readyState !== WebSocket.OPEN) continue;
      const payload = filterMessageForSubscriptions(
        message,
        meta.subscriptions,
      );
      if (!payload) continue;
      safeWsSend(meta, JSON.stringify(payload));
    }

    for (const sse of Array.from(sseClients.values())) {
      if (sse.res.writableEnded) continue;
      const payload = filterMessageForSubscriptions(message, sse.subscriptions);
      if (!payload) continue;
      try {
        sse.res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        sseClients.delete(sse.id);
      }
    }
  };

  const dispatchLocalSymbol = (
    symbol: string,
    message: WsServerMessage,
  ): void => {
    const upper = symbol.trim().toUpperCase();
    const serialized = JSON.stringify(message);

    for (const meta of Array.from(wsClients.values())) {
      if (meta.ws.readyState !== WebSocket.OPEN) continue;
      if (meta.subscriptions.size === 0 || meta.subscriptions.has(upper)) {
        safeWsSend(meta, serialized);
      }
    }

    for (const sse of Array.from(sseClients.values())) {
      if (sse.res.writableEnded) continue;
      if (sse.subscriptions.size === 0 || sse.subscriptions.has(upper)) {
        try {
          sse.res.write(`data: ${serialized}\n\n`);
        } catch {
          sseClients.delete(sse.id);
        }
      }
    }
  };

  const dispatchLocalUser = (
    userId: string,
    message: WsServerMessage,
  ): void => {
    if (!userId) return;
    const serialized = JSON.stringify(message);

    for (const meta of Array.from(wsClients.values())) {
      if (meta.ws.readyState !== WebSocket.OPEN) continue;
      if (!matchesTargetUser(meta.userId, userId)) continue;
      safeWsSend(meta, serialized);
    }

    for (const sse of Array.from(sseClients.values())) {
      if (sse.res.writableEnded) continue;
      if (!matchesTargetUser(sse.userId, userId)) continue;
      try {
        sse.res.write(`data: ${serialized}\n\n`);
      } catch {
        sseClients.delete(sse.id);
      }
    }
  };

  if (cache) {
    void cache
      .subscribe(REALTIME_PUBSUB_CHANNEL, (raw) => {
        const envelope = raw as PubSubEnvelope | null;
        if (!envelope || envelope.originId === instanceId) {
          return;
        }
        if (envelope.target.kind === 'all') {
          dispatchLocalAll(envelope.message);
        } else if (envelope.target.kind === 'symbol') {
          dispatchLocalSymbol(envelope.target.symbol, envelope.message);
        } else if (envelope.target.kind === 'user') {
          dispatchLocalUser(envelope.target.userId, envelope.message);
        }
      })
      .then((unsub) => {
        unsubPubSub = unsub;
      })
      .catch(() => {
        // Ignore subscription startup error
      });
  }

  wss.on('connection', (ws: WebSocket, req?: IncomingMessage) => {
    if (wsClients.size >= MAX_WS_CLIENTS) {
      try {
        ws.close(1013, 'Server busy: maximum realtime clients reached');
      } catch {
        try {
          ws.terminate();
        } catch {
          // Ignore close errors
        }
      }
      return;
    }

    let initialSymbols = new Set<string>();

    if (req?.url) {
      try {
        const parsed = new URL(req.url, 'http://localhost');
        initialSymbols = parseSymbolsList(parsed.searchParams.get('symbols'));
      } catch {
        // Ignore malformed URL query
      }
    }

    const upgradedReq = req as
      | (IncomingMessage & {
          meridianUserId?: string | null;
          meridianSessionHash?: string | null;
        })
      | undefined;
    const userId = upgradedReq?.meridianUserId ?? null;
    const sessionTokenHash = upgradedReq?.meridianSessionHash ?? null;

    const meta: WsClientMeta = {
      ws,
      userId,
      sessionTokenHash,
      subscriptions: initialSymbols,
      isAlive: true,
    };
    wsClients.set(ws, meta);

    const hello: WsServerMessage = {
      type: 'heartbeat',
      timestamp: new Date().toISOString(),
    };
    safeWsSend(meta, JSON.stringify(hello));

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (data) => {
      let parsed: WsClientMessage | null = null;
      try {
        parsed = JSON.parse(String(data)) as WsClientMessage;
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object') return;

      if (parsed.type === 'subscribe' && Array.isArray(parsed.symbols)) {
        for (const sym of parsed.symbols) {
          if (meta.subscriptions.size >= MAX_SUBSCRIPTIONS_PER_CLIENT) {
            break;
          }
          if (typeof sym === 'string' && sym.trim().length > 0) {
            meta.subscriptions.add(sym.trim().toUpperCase());
          }
        }
      } else if (
        parsed.type === 'unsubscribe' &&
        Array.isArray(parsed.symbols)
      ) {
        for (const sym of parsed.symbols) {
          if (typeof sym === 'string') {
            meta.subscriptions.delete(sym.trim().toUpperCase());
          }
        }
      } else if (parsed.type === 'ping') {
        const pongMsg: WsServerMessage = {
          type: 'heartbeat',
          timestamp: new Date().toISOString(),
        };
        safeWsSend(meta, JSON.stringify(pongMsg));
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
    });

    ws.on('error', () => {
      wsClients.delete(ws);
    });
  });

  const heartbeatTimer = setInterval(() => {
    const nowIso = new Date().toISOString();
    const heartbeatPayload = JSON.stringify({
      type: 'heartbeat',
      timestamp: nowIso,
    } satisfies WsServerMessage);

    for (const [ws, meta] of Array.from(wsClients.entries())) {
      if (ws.readyState !== WebSocket.OPEN) {
        wsClients.delete(ws);
        continue;
      }
      if (!meta.isAlive) {
        wsClients.delete(ws);
        ws.terminate();
        continue;
      }
      meta.isAlive = false;
      try {
        ws.ping();
      } catch {
        wsClients.delete(ws);
        continue;
      }
      safeWsSend(meta, heartbeatPayload);
    }

    for (const [id, sse] of Array.from(sseClients.entries())) {
      if (sse.res.writableEnded) {
        sseClients.delete(id);
        continue;
      }
      try {
        sse.res.write(`data: ${heartbeatPayload}\n\n`);
      } catch {
        sseClients.delete(id);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  heartbeatTimer.unref();

  const disconnectSession = (tokenHash: string): number => {
    if (!tokenHash) return 0;
    let disconnected = 0;

    for (const [ws, meta] of wsClients.entries()) {
      if (meta.sessionTokenHash !== tokenHash) continue;
      wsClients.delete(ws);
      disconnected += 1;
      try {
        meta.ws.close(1008, 'Session expired');
      } catch {
        // Ignore close errors on already-closed sockets
      }
    }

    for (const [id, sse] of sseClients.entries()) {
      if (sse.sessionTokenHash !== tokenHash) continue;
      sseClients.delete(id);
      disconnected += 1;
      try {
        if (!sse.res.writableEnded) {
          sse.res.write(SSE_SESSION_REVOKED_FRAME);
          sse.res.end();
        }
      } catch {
        // Ignore end errors on already-closed streams
      }
    }

    return disconnected;
  };

  const revalidateActiveSessions = async (): Promise<number> => {
    const storage = options?.storage;
    if (!storage) return 0;

    const activeHashes = new Set<string>();
    for (const meta of wsClients.values()) {
      if (meta.sessionTokenHash) {
        activeHashes.add(meta.sessionTokenHash);
      }
    }
    for (const sse of sseClients.values()) {
      if (sse.sessionTokenHash) {
        activeHashes.add(sse.sessionTokenHash);
      }
    }
    if (activeHashes.size === 0) return 0;

    let disconnected = 0;
    for (const hash of activeHashes) {
      try {
        const user = await storage.getSessionUser(hash);
        if (!user || user.status !== 'approved') {
          disconnected += disconnectSession(hash);
        }
      } catch {
        // Skip transient storage errors during periodic revalidation
      }
    }
    return disconnected;
  };

  const revalidationIntervalMs =
    options?.revalidationIntervalMs ?? DEFAULT_REVALIDATION_INTERVAL_MS;
  const revalidationTimer =
    options?.storage && revalidationIntervalMs > 0
      ? setInterval(() => {
          void revalidateActiveSessions().catch(() => {
            // Periodic revalidation errors are non-fatal
          });
        }, revalidationIntervalMs)
      : null;
  revalidationTimer?.unref();

  const publishRemote = (envelope: PubSubEnvelope): void => {
    if (!cache) return;
    void cache.publish(REALTIME_PUBSUB_CHANNEL, envelope).catch(() => {
      // Ignore pubsub publish failure
    });
  };

  return {
    broadcast(message: WsServerMessage): void {
      dispatchLocalAll(message);
      publishRemote({
        originId: instanceId,
        target: { kind: 'all' },
        message,
      });
    },

    broadcastToSymbol(symbol: string, message: WsServerMessage): void {
      const upper = symbol.trim().toUpperCase();
      dispatchLocalSymbol(upper, message);
      publishRemote({
        originId: instanceId,
        target: { kind: 'symbol', symbol: upper },
        message,
      });
    },

    broadcastToUser(userId: string, message: WsServerMessage): void {
      if (!userId) return;
      dispatchLocalUser(userId, message);
      publishRemote({
        originId: instanceId,
        target: { kind: 'user', userId },
        message,
      });
    },

    getClientCount(): number {
      return wsClients.size + sseClients.size;
    },

    handleSse(req: Request, res: Response): void {
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        res.status(503).json({
          error: 'Too many active realtime streams. Please retry shortly.',
          code: 'SSE_CAPACITY_EXCEEDED',
        });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const id = crypto.randomUUID();
      const rawSymbols =
        typeof req.query.symbols === 'string' ? req.query.symbols : undefined;

      const meta: SseClientMeta = {
        id,
        userId: req.user?.id ?? null,
        sessionTokenHash: req.sessionTokenHash ?? null,
        res,
        subscriptions: parseSymbolsList(rawSymbols),
      };
      sseClients.set(id, meta);

      const initialHeartbeat: WsServerMessage = {
        type: 'heartbeat',
        timestamp: new Date().toISOString(),
      };
      res.write(`data: ${JSON.stringify(initialHeartbeat)}\n\n`);

      req.on('close', () => {
        sseClients.delete(id);
      });
    },

    disconnectUser(userId: string): number {
      if (!userId) return 0;
      let disconnected = 0;

      for (const [ws, meta] of wsClients.entries()) {
        if (meta.userId !== userId) continue;
        wsClients.delete(ws);
        disconnected += 1;
        try {
          ws.close(4001, 'Session revoked');
        } catch {
          // Ignore close errors on already-closed sockets
        }
      }

      for (const [id, sse] of sseClients.entries()) {
        if (sse.userId !== userId) continue;
        sseClients.delete(id);
        disconnected += 1;
        try {
          if (!sse.res.writableEnded) {
            sse.res.write(SSE_SESSION_REVOKED_FRAME);
            sse.res.end();
          }
        } catch {
          // Ignore end errors on already-closed streams
        }
      }

      return disconnected;
    },

    disconnectSession,

    revalidateActiveSessions,

    async close(): Promise<void> {
      clearInterval(heartbeatTimer);
      if (revalidationTimer) {
        clearInterval(revalidationTimer);
      }
      if (unsubPubSub) {
        await unsubPubSub().catch(() => undefined);
        unsubPubSub = null;
      }
      for (const ws of wsClients.keys()) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      }
      wsClients.clear();
      for (const sse of sseClients.values()) {
        try {
          sse.res.end();
        } catch {
          // Ignore
        }
      }
      sseClients.clear();
    },
  };
}
