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
 * - Closed command enum: fan, restart_meridian, reboot, shutdown.
 * - Strict payload size cap (1 KB) and per-command timeout.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SOCKET_PATH =
  process.env.MERIDIAN_HOST_HELPER_SOCKET || '/run/meridian-host/control.sock';
const SOCKET_GROUP = process.env.MERIDIAN_HOST_HELPER_GROUP || '';

const ALLOWED_FAN_LEVELS = new Set(['auto', 'off', 'low', 'medium', 'high']);
const ALLOWED_SERVICE_OPS = new Set(['restart', 'stop', 'kill']);
const SERVICE_UNIT_REGEX = /^[a-zA-Z0-9@_.-]+\.service$/;

let currentFanMode = 'auto';

const FAN_SPEED_MAP = {
  off: '0',
  low: '1',
  medium: '2',
  high: '3',
};

function findBiosFanControl() {
  const candidates = [
    process.env.DELL_BIOS_FAN_CONTROL_PATH,
    '/usr/local/bin/dell-bios-fan-control',
    '/usr/bin/dell-bios-fan-control',
    '/home/hyder/dell-bios-fan-control/dell-bios-fan-control',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return 'dell-bios-fan-control';
}

export async function handleCommand(payload) {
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
      const biosTool = findBiosFanControl();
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
      const unit = String(payload.unit || '').trim();
      const op = String(payload.op || '').toLowerCase().trim();
      if (!SERVICE_UNIT_REGEX.test(unit)) {
        return { ok: false, message: 'Invalid systemd service unit name.' };
      }
      if (!ALLOWED_SERVICE_OPS.has(op)) {
        return { ok: false, message: 'Invalid operation. Allowed: restart, stop, kill.' };
      }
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

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer();
}
