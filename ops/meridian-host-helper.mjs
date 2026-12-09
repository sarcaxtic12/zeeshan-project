#!/usr/bin/env node
/**
 * Meridian Host Control Helper (Root-Owned Local Unix Socket Daemon)
 *
 * Keeps meridian.service sandboxed with NoNewPrivileges=true while allowing
 * strictly allowlisted admin-only host actions over a local Unix socket
 * (/run/meridian-host/control.sock, mode 0660, root:<meridian-group>).
 *
 * Security invariants:
 * - Zero shell interpolation (execFile with fixed argument arrays only).
 * - Closed command enum: fan, get_state, service_control, restart_meridian, reboot, shutdown.
 * - Fan binary resolved strictly from root-owned, non-group/world-writable
 *   /usr/local/bin/dell-bios-fan-control.
 * - service_control restricted to an explicit allowlist (default: meridian.service,
 *   optionally extended via root-owned MERIDIAN_ALLOWED_SERVICES) intersected with a
 *   hard denylist protecting critical labserver coexistence services.
 * - Strict payload size cap (1 KB) and per-command timeout.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SOCKET_PATH =
  process.env.MERIDIAN_HOST_HELPER_SOCKET || '/run/meridian-host/control.sock';
const SOCKET_GROUP = process.env.MERIDIAN_HOST_HELPER_GROUP || '';

export const DEFAULT_FAN_CONTROL_BIN = '/usr/local/bin/dell-bios-fan-control';
export const ALLOWED_FAN_LEVELS = new Set(['auto', 'off', 'low', 'medium', 'high']);
export const ALLOWED_SERVICE_OPS = new Set(['restart', 'stop', 'kill']);
export const SERVICE_UNIT_REGEX = /^[a-zA-Z0-9@_.-]+\.service$/;

export const DEFAULT_ALLOWED_SERVICES = Object.freeze(['meridian.service']);

/**
 * Hard denylist of critical labserver coexistence units that the host-helper
 * must NEVER stop, kill, or restart even if listed in MERIDIAN_ALLOWED_SERVICES.
 */
export const CRITICAL_DENIED_SERVICES = Object.freeze([
  'sshd.service',
  'ssh.service',
  'pihole-FTL.service',
  'tailscaled.service',
  'meridian-host-helper.service',
  'NetworkManager.service',
  'networking.service',
  'docker.service',
  'smbd.service',
]);

const CRITICAL_DENIED_SERVICES_LOWER = new Set(
  CRITICAL_DENIED_SERVICES.map((unit) => unit.toLowerCase()),
);

let currentFanMode = 'auto';

const FAN_SPEED_MAP = {
  off: '0',
  low: '1',
  medium: '2',
  high: '3',
};

/**
 * Returns true if the unit is protected by the hard labserver coexistence denylist
 * (including any systemd-* unit).
 */
export function isDeniedServiceUnit(unit) {
  if (typeof unit !== 'string') return true;
  const lower = unit.trim().toLowerCase();
  if (!lower) return true;
  if (CRITICAL_DENIED_SERVICES_LOWER.has(lower)) return true;
  if (lower.startsWith('systemd-')) return true;
  return false;
}

/**
 * Builds the effective service_control allowlist from DEFAULT_ALLOWED_SERVICES
 * plus optional root-owned MERIDIAN_ALLOWED_SERVICES, always intersected with
 * the hard critical-service denylist.
 */
export function getAllowedServiceUnits(
  envValue = process.env.MERIDIAN_ALLOWED_SERVICES,
) {
  const allowed = new Set(DEFAULT_ALLOWED_SERVICES);
  if (typeof envValue === 'string' && envValue.trim()) {
    for (const rawEntry of envValue.split(',')) {
      const unit = rawEntry.trim();
      if (!unit) continue;
      if (!SERVICE_UNIT_REGEX.test(unit)) continue;
      if (isDeniedServiceUnit(unit)) continue;
      allowed.add(unit);
    }
  }
  for (const unit of Array.from(allowed)) {
    if (isDeniedServiceUnit(unit)) {
      allowed.delete(unit);
    }
  }
  return allowed;
}

/**
 * Validates a service_control request against unit syntax, op enum, hard denylist,
 * and closed allowlist.
 */
export function validateServiceControlRequest(
  rawUnit,
  rawOp,
  envValue = process.env.MERIDIAN_ALLOWED_SERVICES,
) {
  const unit = String(rawUnit || '').trim();
  const op = String(rawOp || '').toLowerCase().trim();

  if (!SERVICE_UNIT_REGEX.test(unit)) {
    return { ok: false, message: 'Invalid systemd service unit name.' };
  }
  if (!ALLOWED_SERVICE_OPS.has(op)) {
    return { ok: false, message: 'Invalid operation. Allowed: restart, stop, kill.' };
  }
  if (isDeniedServiceUnit(unit)) {
    return {
      ok: false,
      message: `Service unit "${unit}" is blocked by the critical labserver denylist.`,
    };
  }
  const allowed = getAllowedServiceUnits(envValue);
  if (!allowed.has(unit)) {
    return {
      ok: false,
      message: `Service unit "${unit}" is not in the host-helper allowlist.`,
    };
  }
  return { ok: true, unit, op };
}

/**
 * Resolves and verifies the root-owned fan control binary strictly at
 * /usr/local/bin/dell-bios-fan-control (uid === 0 and non-group/world-writable).
 */
export function resolveFanControlBinary(options = {}) {
  const binPath = options.binPath ?? DEFAULT_FAN_CONTROL_BIN;
  if (typeof binPath !== 'string' || binPath !== DEFAULT_FAN_CONTROL_BIN) {
    return {
      ok: false,
      path: null,
      message: `Refusing non-standard fan binary path; only root-owned ${DEFAULT_FAN_CONTROL_BIN} is permitted.`,
    };
  }

  const statFn = options.statSync ?? fs.statSync;
  const lstatFn =
    options.lstatSync ?? (options.statSync ? options.statSync : fs.lstatSync);

  try {
    const lstat = lstatFn(binPath);
    if (
      lstat &&
      typeof lstat.isSymbolicLink === 'function' &&
      lstat.isSymbolicLink() &&
      lstat.uid !== 0
    ) {
      return {
        ok: false,
        path: null,
        message: `Refusing to execute ${binPath}: symlink must be owned by root (uid=0, found uid=${lstat.uid}).`,
      };
    }

    const stat = statFn(binPath);
    if (!stat || (typeof stat.isFile === 'function' && !stat.isFile())) {
      return {
        ok: false,
        path: null,
        message: `Refusing to execute ${binPath}: target must be a regular file.`,
      };
    }
    if (stat.uid !== 0) {
      return {
        ok: false,
        path: null,
        message: `Refusing to execute ${binPath}: must be owned by root (uid=0, found uid=${stat.uid}).`,
      };
    }
    if ((stat.mode & 0o022) !== 0) {
      const octal = (stat.mode & 0o777).toString(8).padStart(4, '0');
      return {
        ok: false,
        path: null,
        message: `Refusing to execute ${binPath}: must not be group- or world-writable (mode=${octal}).`,
      };
    }
    return { ok: true, path: binPath, message: 'OK' };
  } catch (err) {
    const detail = err && typeof err === 'object' ? err.code || err.message : String(err);
    return {
      ok: false,
      path: null,
      message: `Fan control binary ${binPath} is not installed safely as root (${detail}).`,
    };
  }
}

export async function handleCommand(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || typeof payload.action !== 'string') {
    return { ok: false, message: 'Invalid command payload.' };
  }

  switch (payload.action) {
    case 'fan': {
      const level = String(payload.level || '').toLowerCase().trim();
      if (!ALLOWED_FAN_LEVELS.has(level)) {
        return {
          ok: false,
          message: 'Invalid fan level. Allowed: auto, off, low, medium, high.',
        };
      }
      const fanCheck = resolveFanControlBinary(options.fanBinaryOptions);
      if (!fanCheck.ok || !fanCheck.path) {
        return {
          ok: false,
          message: fanCheck.message,
        };
      }
      const biosTool = fanCheck.path;
      if (level === 'auto') {
        try {
          await execFileAsync(biosTool, ['enable'], { timeout: 8000 });
          currentFanMode = 'auto';
          return {
            ok: true,
            appliedLevel: 'auto',
            currentFanMode,
            message: 'Fan control set to Auto (BIOS managed).',
          };
        } catch (err) {
          return {
            ok: false,
            message: `Failed to enable BIOS fan control: ${err.stderr?.trim() || err.message}`,
          };
        }
      }

      try {
        await execFileAsync(biosTool, ['disable'], { timeout: 8000 });
      } catch (err) {
        return {
          ok: false,
          message: `Failed to disable BIOS fan control: ${err.stderr?.trim() || err.message}`,
        };
      }

      let i8kLevel = FAN_SPEED_MAP[level];
      try {
        await execFileAsync('i8kfan', [i8kLevel, i8kLevel], { timeout: 8000 });
      } catch (err) {
        if (i8kLevel === '3') {
          i8kLevel = '2';
          try {
            await execFileAsync('i8kfan', [i8kLevel, i8kLevel], { timeout: 8000 });
            currentFanMode = 'high';
            return {
              ok: true,
              appliedLevel: 'high (level 2 max)',
              currentFanMode,
              message: 'Fan speed set to High (level 2 max supported on this laptop).',
            };
          } catch (fallbackErr) {
            return {
              ok: false,
              message: `Failed to set fan speed via i8kfan: ${fallbackErr.stderr?.trim() || fallbackErr.message}`,
            };
          }
        }
        return {
          ok: false,
          message: `Failed to set fan speed via i8kfan: ${err.stderr?.trim() || err.message}`,
        };
      }

      currentFanMode = level;
      return {
        ok: true,
        appliedLevel: level,
        currentFanMode,
        message: `Fan speed set to ${level}.`,
      };
    }

    case 'get_state': {
      return {
        ok: true,
        currentFanMode,
        message: 'State retrieved.',
      };
    }

    case 'service_control': {
      const validation = validateServiceControlRequest(
        payload.unit,
        payload.op,
        options.allowedServicesEnv ?? process.env.MERIDIAN_ALLOWED_SERVICES,
      );
      if (!validation.ok) {
        return { ok: false, message: validation.message };
      }
      const { unit, op } = validation;
      if (unit === 'meridian.service' && op === 'restart') {
        setTimeout(() => {
          execFile('systemctl', ['restart', unit], { timeout: 10000 }, () => {});
        }, 250);
        return { ok: true, message: `Restarting ${unit}…` };
      }
      try {
        await execFileAsync('systemctl', [op, unit], { timeout: 10000 });
        return { ok: true, message: `Executed ${op} on ${unit}.` };
      } catch (err) {
        return {
          ok: false,
          message: `Failed to ${op} ${unit}: ${err.stderr?.trim() || err.message}`,
        };
      }
    }

    case 'restart_meridian': {
      setTimeout(() => {
        execFile('systemctl', ['restart', 'meridian.service'], { timeout: 10000 }, () => {});
      }, 250);
      return { ok: true, message: 'Restarting meridian.service…' };
    }

    case 'reboot': {
      setTimeout(() => {
        execFile('systemctl', ['reboot'], { timeout: 10000 }, () => {});
      }, 400);
      return { ok: true, message: 'Rebooting server…' };
    }

    case 'shutdown': {
      setTimeout(() => {
        execFile('systemctl', ['poweroff'], { timeout: 10000 }, () => {});
      }, 400);
      return { ok: true, message: 'Powering off server…' };
    }

    default:
      return { ok: false, message: `Unsupported action: ${payload.action}` };
  }
}

function startServer() {
  const dir = path.dirname(SOCKET_PATH);
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  if (fs.existsSync(SOCKET_PATH)) {
    fs.unlinkSync(SOCKET_PATH);
  }

  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let raw = '';
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 1024) {
        socket.end(`${JSON.stringify({ ok: false, message: 'Payload too large.' })}\n`);
        socket.destroy();
      }
    });
    socket.on('end', async () => {
      try {
        const parsed = JSON.parse(raw.trim());
        const result = await handleCommand(parsed);
        socket.end(`${JSON.stringify(result)}\n`);
      } catch {
        socket.end(`${JSON.stringify({ ok: false, message: 'Malformed JSON command.' })}\n`);
      }
    });
  });

  server.listen(SOCKET_PATH, () => {
    fs.chmodSync(SOCKET_PATH, 0o660);
    if (SOCKET_GROUP) {
      execFile('chgrp', [SOCKET_GROUP, SOCKET_PATH], () => {});
    }
    console.log(`[meridian-host-helper] Listening on ${SOCKET_PATH}`);
  });

  const cleanup = () => {
    server.close(() => {
      try {
        if (fs.existsSync(SOCKET_PATH)) fs.unlinkSync(SOCKET_PATH);
      } catch {
        // ignore
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

const __filename = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  startServer();
}
