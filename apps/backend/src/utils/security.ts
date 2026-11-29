import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Request } from 'express';
import { normalizeUsername } from '@meridian/shared';
import type { AppConfig } from '../config.js';

const PROCESS_HMAC_KEY = crypto.randomBytes(32);
const MAX_SECRET_CANDIDATE_LENGTH = 512;

export type RequestOriginKind =
  | 'direct-lan'
  | 'direct-loopback'
  | 'funnel-or-proxied'
  | 'external';

export interface RequestOriginClassification {
  kind: RequestOriginKind;
  accessContext: 'lan' | 'remote';
  isProxied: boolean;
  socketIp: string;
}

export function normalizeIp(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let ip = raw.trim();
  if (!ip) return '';
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) {
    ip = ip.slice(0, zoneIdx);
  }
  ip = ip.toLowerCase();
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (isValidIpv4(mapped)) {
      return mapped;
    }
  }
  return ip;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isValidIpv4(ip: string): boolean {
  return parseIpv4Octets(ip) !== null;
}

export function isLoopbackIp(rawIp: string | undefined | null): boolean {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  if (ip === '::1' || ip === '0:0:0:0:0:0:0:1' || ip === 'localhost') {
    return true;
  }
  const octets = parseIpv4Octets(ip);
  return octets !== null && octets[0] === 127;
}

export function isPrivateLanIp(rawIp: string | undefined | null): boolean {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b] = octets;
  // RFC 1918 private ranges: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function extractHostnameFromHostHeader(rawHost: string | undefined): string {
  if (!rawHost || typeof rawHost !== 'string') return '';
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const closeBracket = trimmed.indexOf(']');
    if (closeBracket > 1) {
      return trimmed.slice(1, closeBracket);
    }
    return trimmed;
  }
  const firstColon = trimmed.indexOf(':');
  return firstColon >= 0 ? trimmed.slice(0, firstColon) : trimmed;
}

function isLocalOrLanHost(hostHeader: string | undefined): boolean {
  if (!hostHeader || !hostHeader.trim()) return true;
  const hostname = extractHostnameFromHostHeader(hostHeader);
  if (!hostname) return true;
  if (hostname === 'localhost') return true;
  if (isLoopbackIp(hostname)) return true;
  if (isPrivateLanIp(hostname)) return true;
  return false;
}

/**
 * Classifies a request's network origin strictly anchored on the unforgeable TCP socket peer IP.
 * Direct RFC-1918 clients cannot spoof proxy headers; loopback clients carrying Funnel/forwarding
 * headers or external Host headers (e.g., *.ts.net) fail closed as remote proxied traffic.
 */
export function classifyRequestOrigin(
  req: IncomingMessage,
): RequestOriginClassification {
  const socketIp = normalizeIp(req.socket?.remoteAddress);

  if (!isLoopbackIp(socketIp) && isPrivateLanIp(socketIp)) {
    return {
      kind: 'direct-lan',
      accessContext: 'lan',
      isProxied: false,
      socketIp,
    };
  }

  if (isLoopbackIp(socketIp)) {
    const headers = req.headers;
    const hasFunnelHeader = Boolean(headers['tailscale-funnel-request']);
    const hasForwardingHeaders = Boolean(
      headers['x-forwarded-for'] ||
        headers['x-forwarded-host'] ||
        headers['x-forwarded-proto'],
    );
    const hostHeader =
      typeof headers.host === 'string' ? headers.host : undefined;
    const isExternalHost = !isLocalOrLanHost(hostHeader);

    if (hasFunnelHeader || hasForwardingHeaders || isExternalHost) {
      return {
        kind: 'funnel-or-proxied',
        accessContext: 'remote',
        isProxied: true,
        socketIp,
      };
    }

    return {
      kind: 'direct-loopback',
      accessContext: 'lan',
      isProxied: false,
      socketIp,
    };
  }

  return {
    kind: 'external',
    accessContext: 'remote',
    isProxied: false,
    socketIp,
  };
}

function expandIpv6Groups(ip: string): number[] | null {
  let working = ip.toLowerCase();
  // Convert trailing embedded IPv4 (e.g. ::ffff:192.0.2.1) into two 16-bit groups
  const lastColon = working.lastIndexOf(':');
  if (lastColon >= 0 && working.slice(lastColon + 1).includes('.')) {
    const ipv4Part = working.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const segs = part.split(':');
    const out: number[] = [];
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
      out.push(Number.parseInt(seg, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parsePart(halves[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parsePart(halves[0]!);
  const right = parsePart(halves[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function maskIpv6To56(ip: string): string {
  const groups = expandIpv6Groups(ip);
  if (!groups) return ip;
  const g0 = groups[0]!.toString(16).padStart(4, '0');
  const g1 = groups[1]!.toString(16).padStart(4, '0');
  const g2 = groups[2]!.toString(16).padStart(4, '0');
  const g3Masked = (groups[3]! & 0xff00).toString(16).padStart(4, '0');
  return `${g0}:${g1}:${g2}:${g3Masked}::/56`;
}

export function getRequestClientIp(
  req: Request | IncomingMessage,
): string | null {
  const expressIp =
    'ip' in req && typeof req.ip === 'string' ? req.ip : undefined;
  const raw = expressIp || req.socket?.remoteAddress || '';
  const normalized = normalizeIp(raw);
  return normalized.length > 0 ? normalized : null;
}

export function getRateLimitClientKey(req: Request | IncomingMessage): string {
  const ip = getRequestClientIp(req);
  if (!ip) return 'unknown';
  if (ip.includes(':')) {
    return maskIpv6To56(ip);
  }
  return ip;
}

/**
 * Constant-time secret verification using a process-random HMAC-SHA256 key so differing
 * candidate lengths do not leak the secret's byte length and oversized inputs cannot cause CPU DoS.
 */
export function timingSafeSecretEquals(
  candidate: string,
  expected: string,
): boolean {
  if (
    typeof expected !== 'string' ||
    expected.length === 0 ||
    typeof candidate !== 'string' ||
    candidate.length === 0 ||
    candidate.length > MAX_SECRET_CANDIDATE_LENGTH
  ) {
    return false;
  }
  const digestA = crypto
    .createHmac('sha256', PROCESS_HMAC_KEY)
    .update(candidate, 'utf8')
    .digest();
  const digestB = crypto
    .createHmac('sha256', PROCESS_HMAC_KEY)
    .update(expected, 'utf8')
    .digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Performs an equivalent constant-time HMAC comparison against a dummy fixed value
 * so non-admin or unknown-user login paths exhibit uniform timing characteristics.
 */
export function constantTimeSecretDummyCheck(candidate: string): void {
  const safeInput =
    typeof candidate === 'string'
      ? candidate.slice(0, MAX_SECRET_CANDIDATE_LENGTH)
      : '';
  const digestA = crypto
    .createHmac('sha256', PROCESS_HMAC_KEY)
    .update(safeInput, 'utf8')
    .digest();
  const digestB = crypto
    .createHmac('sha256', PROCESS_HMAC_KEY)
    .update('meridian-dummy-constant-secret-check', 'utf8')
    .digest();
  crypto.timingSafeEqual(digestA, digestB);
}

export function isConfiguredAdminUsername(
  username: string,
  cfg: Pick<AppConfig, 'adminUsername'>,
): boolean {
  const configured = cfg.adminUsername?.trim();
  if (!configured) return false;
  return (
    normalizeUsername(username).toLowerCase() ===
    normalizeUsername(configured).toLowerCase()
  );
}

export function parseCookies(
  cookieHeader: string | undefined,
): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}
