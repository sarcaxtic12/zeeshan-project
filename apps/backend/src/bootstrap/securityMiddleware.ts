import cors from 'cors';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { AppConfig } from '../config.js';

export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[],
  publicBaseUrl?: string,
): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    return true;
  }
  const hasPublicBaseUrl = Boolean(
    publicBaseUrl && publicBaseUrl.trim().length > 0,
  );
  if (hasPublicBaseUrl) {
    try {
      const expectedOrigin = new URL(publicBaseUrl!).origin.toLowerCase();
      const requestOrigin = new URL(origin).origin.toLowerCase();
      if (requestOrigin === expectedOrigin) {
        return true;
      }
    } catch {
      // Ignore malformed origin or publicBaseUrl
    }
  }
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:') ||
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i.test(
      origin,
    ) ||
    /^https?:\/\/[a-z0-9-]+\.(local|lan|home)(?::\d+)?$/i.test(origin) ||
    (!hasPublicBaseUrl &&
      /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net(?::\d+)?$/i.test(origin))
  ) {
    return true;
  }
  return false;
}

export function applySecurityMiddleware(app: Express, cfg: AppConfig): void {
  app.set('trust proxy', 'loopback');
  const isProd = cfg.nodeEnv === 'production';

  // ARCH-01: Baseline Helmet CSP with static upgradeInsecureRequests: null and hsts: false
  // so direct RFC-1918 plain-HTTP LAN traffic (http://192.168.x.x:4100) is never forced to HTTPS.
  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: false,
      crossOriginOpenerPolicy: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            "'sha256-P+ZBazn1UyZDXJf/vVVc1lm420PPdrCCP1Mso3+rK4A='",
          ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
      hsts: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  // Per-request HTTPS hardening: relies on `trust proxy: 'loopback'` so `req.secure`
  // is true ONLY for direct TLS or loopback-terminated Tailscale Serve/Funnel HTTPS.
  app.use((req, res, next) => {
    const rawProto = req.headers['x-forwarded-proto'];
    const firstProto =
      typeof rawProto === 'string'
        ? rawProto.split(',')[0]?.trim().toLowerCase()
        : '';
    const isLoopbackPeer =
      req.socket?.remoteAddress === '127.0.0.1' ||
      req.socket?.remoteAddress === '::1' ||
      req.socket?.remoteAddress === '::ffff:127.0.0.1';
    const isHttps = Boolean(
      req.secure || (isLoopbackPeer && firstProto === 'https'),
    );

    if (isProd && isHttps) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
      const csp = res.getHeader('Content-Security-Policy');
      if (
        typeof csp === 'string' &&
        !csp.includes('upgrade-insecure-requests')
      ) {
        res.setHeader(
          'Content-Security-Policy',
          `${csp}; upgrade-insecure-requests`,
        );
      }
    }
    next();
  });

  // AC-05: Opt-in Client Hints for richer browser/device telemetry.
  app.use((_req, res, next) => {
    res.setHeader(
      'Accept-CH',
      'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Model',
    );
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        if (isOriginAllowed(origin, cfg.corsOrigins, cfg.publicBaseUrl)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS origin not allowed: ${origin}`));
        }
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      max: 600,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.path === '/health' || req.path === '/stream',
    }),
  );
}

export function attachErrorHandler(app: Express): void {
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && err instanceof Error
          ? err.message
          : 'Internal server error';
      if (statusCode >= 500) {
        console.error('[meridian-backend] unhandled error:', err);
      }
      res.status(statusCode).json({ error: message });
    },
  );
}
