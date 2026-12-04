import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  FanSpeedLevel,
  HostControlCapabilities,
  HostHardwareAverages,
  HostHardwareSnapshot,
  HostProcessInfo,
  HostServiceControlAction,
  HostServiceStatus,
} from '@meridian/shared';

const execFileAsync = promisify(execFile);

export const DEFAULT_HOST_HELPER_SOCKET = '/run/meridian-host/control.sock';

const SERVICE_FRIENDLY_LABELS: Record<string, string> = {
  'meridian.service': 'Meridian Server',
  'meridian-host-helper.service': 'Host Control Helper',
  'devbot.service': 'Auto-Git-Commits Bot',
  'pihole-FTL.service': 'Pi-hole DNS',
  'tailscaled.service': 'Tailscale VPN',
  'docker.service': 'Docker',
  'smbd.service': 'Samba File Share',
  'actions.runner.sarcaxtic12-zeeshan-project.labserver-meridian.service':
    'GitHub Actions Runner',
};

export type HostControlAction =
  | { action: 'fan'; level: FanSpeedLevel }
  | { action: 'get_state' }
  | { action: 'service_control'; unit: string; op: HostServiceControlAction }
  | { action: 'restart_meridian' }
  | { action: 'reboot' }
  | { action: 'shutdown' };

export interface HostControlResult {
  ok: boolean;
  message: string;
  appliedLevel?: string;
  currentFanMode?: FanSpeedLevel;
}

interface TelemetrySample {
  capturedAtMs: number;
  cpuLoadPct: number;
  ramUsedPct: number;
  cpuPackageTempC: number | null;
  cpuCoreAvgTempC: number | null;
  fanRpm: number | null;
  gpuLoadPct: number | null;
  vramUsedPct: number | null;
}

const MAX_SAMPLES_24H = 288;
const WINDOW_24H_MS = 24 * 60 * 60 * 1000;

async function readTextSafe(filePath: string): Promise<string | null> {
  try {
    return (await fs.readFile(filePath, 'utf8')).trim();
  } catch {
    return null;
  }
}

export function parseProcStatCpuLine(line: string): { idle: number; total: number } | null {
  const parts = line.trim().split(/\s+/);
  if (parts[0] !== 'cpu' || parts.length < 5) return null;
  const nums = parts.slice(1).map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  const total = nums.reduce((acc, n) => acc + n, 0);
  if (total <= 0) return null;
  return { idle, total };
}

export function parseNvidiaSmiCsv(
  stdout: string,
): { gpuLoadPct: number; vramUsedPct: number } | null {
  const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim();
  if (!firstLine) return null;
  const parts = firstLine.split(',').map((s) => Number.parseFloat(s.trim()));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [gpuLoadPct, vramUsed, vramTotal] = parts;
  const vramUsedPct =
    vramTotal > 0 ? Number(((vramUsed / vramTotal) * 100).toFixed(1)) : 0;
  return {
    gpuLoadPct: Number(gpuLoadPct.toFixed(1)),
    vramUsedPct,
  };
}

export function parsePsOutput(stdout: string, limit = 15): HostProcessInfo[] {
  const lines = stdout.trim().split(/\r?\n/).slice(1);
  const items: HostProcessInfo[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const match = /^(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)$/.exec(trimmed);
    if (!match) continue;
    const pid = Number.parseInt(match[1], 10);
    const name = match[2];
    const cpuPct = Number.parseFloat(match[3]);
    const rssKb = Number.parseInt(match[4], 10);
    if (!Number.isFinite(pid) || !Number.isFinite(cpuPct) || !Number.isFinite(rssKb)) {
      continue;
    }
    items.push({
      pid,
      name,
      cpuPct: Number(cpuPct.toFixed(1)),
      ramMb: Number((rssKb / 1024).toFixed(1)),
    });
    if (items.length >= limit) break;
  }
  return items;
}

export function parseDfRootOutput(
  stdout: string,
): { diskUsedBytes: number; diskTotalBytes: number; diskUsedPct: number } | null {
  const lines = stdout.trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const parts = lines[1].trim().split(/\s+/);
  if (parts.length < 4) return null;
  const total = Number.parseInt(parts[1], 10);
  const used = Number.parseInt(parts[2], 10);
  if (!Number.isFinite(total) || !Number.isFinite(used) || total <= 0) return null;
  return {
    diskUsedBytes: used,
    diskTotalBytes: total,
    diskUsedPct: Number(((used / total) * 100).toFixed(1)),
  };
}

export class HostHealthService {
  private readonly socketPath: string;
  private readonly samples: TelemetrySample[] = [];
  private prevCpuSample: { idle: number; total: number } | null = null;
  private lastKnownFanMode: FanSpeedLevel | null = null;

  constructor(socketPath = process.env.MERIDIAN_HOST_HELPER_SOCKET || DEFAULT_HOST_HELPER_SOCKET) {
    this.socketPath = socketPath;
  }

  private async readCpuLoadPct(): Promise<number> {
    if (process.platform === 'linux') {
      const stat = await readTextSafe('/proc/stat');
      const firstLine = stat?.split('\n')[0];
      if (firstLine) {
        const cur = parseProcStatCpuLine(firstLine);
        if (cur) {
          const prev = this.prevCpuSample;
          this.prevCpuSample = cur;
          if (prev && cur.total > prev.total) {
            const totalDiff = cur.total - prev.total;
            const idleDiff = Math.max(0, cur.idle - prev.idle);
            const pct = ((totalDiff - idleDiff) / totalDiff) * 100;
            return Number(Math.max(0, Math.min(100, pct)).toFixed(1));
          }
        }
      }
    }
    const cpuCount = Math.max(1, os.cpus().length);
    const load1m = os.loadavg()[0] ?? 0;
    const est = Math.max(0, Math.min(100, (load1m / cpuCount) * 100));
    return Number(est.toFixed(1));
  }

  private async readMemoryStats(): Promise<{
    ramUsedBytes: number;
    ramTotalBytes: number;
    ramUsedPct: number;
  }> {
    const total = os.totalmem();
    let available = os.freemem();
    if (process.platform === 'linux') {
      const meminfo = await readTextSafe('/proc/meminfo');
      const match = meminfo?.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      if (match) {
        const kb = Number.parseInt(match[1], 10);
        if (Number.isFinite(kb)) available = kb * 1024;
      }
    }
    const used = Math.max(0, total - available);
    const pct = total > 0 ? Number(((used / total) * 100).toFixed(1)) : 0;
    return { ramUsedBytes: used, ramTotalBytes: total, ramUsedPct: pct };
  }

  private async readDiskStats(): Promise<{
    diskUsedBytes: number | null;
    diskTotalBytes: number | null;
    diskUsedPct: number | null;
  }> {
    if (process.platform !== 'linux') {
      return { diskUsedBytes: null, diskTotalBytes: null, diskUsedPct: null };
    }
    try {
      const { stdout } = await execFileAsync('df', ['-B1', '/'], {
        timeout: 2500,
        maxBuffer: 64 * 1024,
      });
      const parsed = parseDfRootOutput(stdout);
      if (parsed) return parsed;
    } catch {
      // Fall through cleanly
    }
    return { diskUsedBytes: null, diskTotalBytes: null, diskUsedPct: null };
  }

  private async readLinuxThermalsAndFans(): Promise<{
    cpuPackageTempC: number | null;
    cpuCoreAvgTempC: number | null;
    fanRpm: number | null;
  }> {
    if (process.platform !== 'linux') {
      return { cpuPackageTempC: null, cpuCoreAvgTempC: null, fanRpm: null };
    }

    let packageTemp: number | null = null;
    const coreTemps: number[] = [];
    const fanRpms: number[] = [];

    try {
      const hwmonRoot = '/sys/class/hwmon';
      const dirs = await fs.readdir(hwmonRoot);
      for (const dir of dirs) {
        const base = path.join(hwmonRoot, dir);
        const name = (await readTextSafe(path.join(base, 'name')))?.toLowerCase() ?? '';
        let entries: string[] = [];
        try {
          entries = await fs.readdir(base);
        } catch {
          continue;
        }

        for (const entry of entries) {
          if (/^fan\d+_input$/.test(entry)) {
            const raw = await readTextSafe(path.join(base, entry));
            const rpm = raw ? Number.parseInt(raw, 10) : Number.NaN;
            if (Number.isFinite(rpm) && rpm >= 0) {
              fanRpms.push(rpm);
            }
          }
          if (name.includes('coretemp') && /^temp\d+_input$/.test(entry)) {
            const idx = entry.replace('temp', '').replace('_input', '');
            const label = (await readTextSafe(path.join(base, `temp${idx}_label`))) ?? '';
            const raw = await readTextSafe(path.join(base, entry));
            const milliC = raw ? Number.parseInt(raw, 10) : Number.NaN;
            if (Number.isFinite(milliC) && milliC > 0) {
              const tempC = milliC / 1000;
              if (label.includes('Package id')) {
                packageTemp = Number(tempC.toFixed(1));
              } else if (label.includes('Core')) {
                coreTemps.push(tempC);
              }
            }
          }
        }
      }
    } catch {
      // hwmon unavailable
    }

    // Fallback to generic ACPI thermal zones if coretemp package wasn't found
    if (packageTemp === null) {
      try {
        const tzRoot = '/sys/class/thermal';
        const dirs = await fs.readdir(tzRoot);
        const acpiTemps: number[] = [];
        for (const dir of dirs) {
          if (!dir.startsWith('thermal_zone')) continue;
          const raw = await readTextSafe(path.join(tzRoot, dir, 'temp'));
          const milliC = raw ? Number.parseInt(raw, 10) : Number.NaN;
          if (Number.isFinite(milliC) && milliC > 0 && milliC < 130_000) {
            acpiTemps.push(milliC / 1000);
          }
        }
        if (acpiTemps.length > 0) {
          packageTemp = Number(Math.max(...acpiTemps).toFixed(1));
        }
      } catch {
        // thermal zones unavailable
      }
    }

    const cpuCoreAvgTempC =
      coreTemps.length > 0
        ? Number((coreTemps.reduce((a, b) => a + b, 0) / coreTemps.length).toFixed(1))
        : null;
    const fanRpm =
      fanRpms.length > 0
        ? Math.round(fanRpms.reduce((a, b) => a + b, 0) / fanRpms.length)
        : null;

    return { cpuPackageTempC: packageTemp, cpuCoreAvgTempC, fanRpm };
  }

  private async readPowerSupply(): Promise<{
    batteryPct: number | null;
    acConnected: boolean | null;
  }> {
    if (process.platform !== 'linux') {
      return { batteryPct: null, acConnected: null };
    }
    let batteryPct: number | null = null;
    let acConnected: boolean | null = null;
    try {
      const root = '/sys/class/power_supply';
      const entries = await fs.readdir(root);
      for (const entry of entries) {
        const base = path.join(root, entry);
        if (entry.startsWith('BAT') && batteryPct === null) {
          const cap = await readTextSafe(path.join(base, 'capacity'));
          const parsed = cap ? Number.parseInt(cap, 10) : Number.NaN;
          if (Number.isFinite(parsed)) batteryPct = Math.max(0, Math.min(100, parsed));
        }
        if ((entry.startsWith('AC') || entry.startsWith('ADP')) && acConnected === null) {
          const online = await readTextSafe(path.join(base, 'online'));
          if (online === '1') acConnected = true;
          else if (online === '0') acConnected = false;
        }
      }
    } catch {
      // No power supply sysfs
    }
    return { batteryPct, acConnected };
  }

  private async readGpuStats(): Promise<{
    gpuLoadPct: number | null;
    vramUsedPct: number | null;
  }> {
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
        { timeout: 2500, maxBuffer: 32 * 1024 },
      );
      const parsed = parseNvidiaSmiCsv(stdout);
      if (parsed) return parsed;
    } catch {
      // nvidia-smi not installed or no NVIDIA GPU
    }
    return { gpuLoadPct: null, vramUsedPct: null };
  }

  async collectHardwareSnapshot(): Promise<HostHardwareSnapshot> {
    const [cpuLoadPct, mem, disk, thermals, power, gpu] = await Promise.all([
      this.readCpuLoadPct(),
      this.readMemoryStats(),
      this.readDiskStats(),
      this.readLinuxThermalsAndFans(),
      this.readPowerSupply(),
      this.readGpuStats(),
    ]);

    const snapshot: HostHardwareSnapshot = {
      cpuLoadPct,
      ramUsedBytes: mem.ramUsedBytes,
      ramTotalBytes: mem.ramTotalBytes,
      ramUsedPct: mem.ramUsedPct,
      diskUsedBytes: disk.diskUsedBytes,
      diskTotalBytes: disk.diskTotalBytes,
      diskUsedPct: disk.diskUsedPct,
      cpuPackageTempC: thermals.cpuPackageTempC,
      cpuCoreAvgTempC: thermals.cpuCoreAvgTempC,
      fanRpm: thermals.fanRpm,
      gpuLoadPct: gpu.gpuLoadPct,
      vramUsedPct: gpu.vramUsedPct,
      batteryPct: power.batteryPct,
      acConnected: power.acConnected,
      hostUptimeSec: Math.round(os.uptime()),
      hostname: os.hostname(),
      platform: `${process.platform} ${os.arch()}`,
      capturedAt: new Date().toISOString(),
    };

    this.recordSample(snapshot);
    return snapshot;
  }

  private recordSample(snap: HostHardwareSnapshot): void {
    const nowMs = Date.now();
    this.samples.push({
      capturedAtMs: nowMs,
      cpuLoadPct: snap.cpuLoadPct,
      ramUsedPct: snap.ramUsedPct,
      cpuPackageTempC: snap.cpuPackageTempC,
      cpuCoreAvgTempC: snap.cpuCoreAvgTempC,
      fanRpm: snap.fanRpm,
      gpuLoadPct: snap.gpuLoadPct,
      vramUsedPct: snap.vramUsedPct,
    });
    const cutoff = nowMs - WINDOW_24H_MS;
    while (this.samples.length > MAX_SAMPLES_24H || (this.samples[0] && this.samples[0].capturedAtMs < cutoff)) {
      this.samples.shift();
    }
  }

  getAverages24h(): HostHardwareAverages {
    const avg = (values: Array<number | null>, decimals = 1): number | null => {
      const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
      if (valid.length === 0) return null;
      const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
      return Number(mean.toFixed(decimals));
    };

    return {
      sampleCount: this.samples.length,
      cpuLoadPct: avg(this.samples.map((s) => s.cpuLoadPct)),
      ramUsedPct: avg(this.samples.map((s) => s.ramUsedPct)),
      cpuPackageTempC: avg(this.samples.map((s) => s.cpuPackageTempC)),
      cpuCoreAvgTempC: avg(this.samples.map((s) => s.cpuCoreAvgTempC)),
      fanRpm: avg(this.samples.map((s) => s.fanRpm), 0),
      gpuLoadPct: avg(this.samples.map((s) => s.gpuLoadPct)),
      vramUsedPct: avg(this.samples.map((s) => s.vramUsedPct)),
    };
  }

  async collectServices(): Promise<{
    services: HostServiceStatus[];
    runningServicesCount: number | null;
  }> {
    if (process.platform !== 'linux') {
      return { services: [], runningServicesCount: null };
    }

    try {
      const { stdout } = await execFileAsync(
        'systemctl',
        ['list-units', '--type=service', '--state=running', '--no-legend', '--no-pager', '--plain'],
        { timeout: 3000, maxBuffer: 512 * 1024 },
      );
      const lines = stdout
        .trim()
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      const services: HostServiceStatus[] = [];
      for (const line of lines) {
        const parts = line.split(/\s+/);
        const unitName = parts[0];
        if (!unitName || !unitName.endsWith('.service')) continue;
        const activeState = parts[2] ?? 'active';
        const subState = parts[3] ?? 'running';
        const desc = parts.slice(4).join(' ').trim();
        const friendly =
          SERVICE_FRIENDLY_LABELS[unitName] ??
          (desc || unitName.replace(/\.service$/, ''));
        services.push({
          name: unitName,
          label: friendly,
          state:
            activeState === 'active'
              ? 'active'
              : activeState === 'failed'
                ? 'failed'
                : activeState === 'inactive'
                  ? 'inactive'
                  : 'unknown',
          subState,
        });
      }

      // Put pinned key services first, then alphabetical
      services.sort((a, b) => {
        const aPinned = a.name in SERVICE_FRIENDLY_LABELS ? 0 : 1;
        const bPinned = b.name in SERVICE_FRIENDLY_LABELS ? 0 : 1;
        if (aPinned !== bPinned) return aPinned - bPinned;
        return a.label.localeCompare(b.label);
      });

      return { services, runningServicesCount: services.length };
    } catch {
      return { services: [], runningServicesCount: null };
    }
  }

  getLastKnownFanMode(): FanSpeedLevel | null {
    return this.lastKnownFanMode;
  }

  async syncFanModeFromHelper(): Promise<FanSpeedLevel | null> {
    const res = await this.executeHostControl({ action: 'get_state' });
    if (res.ok && res.currentFanMode) {
      this.lastKnownFanMode = res.currentFanMode;
    }
    return this.lastKnownFanMode;
  }

  async collectTopProcesses(limit = 15): Promise<HostProcessInfo[]> {
    if (process.platform !== 'linux') {
      return [];
    }
    try {
      const { stdout } = await execFileAsync(
        'ps',
        ['-eo', 'pid,comm,%cpu,rss', '--sort=-%cpu'],
        { timeout: 2500, maxBuffer: 256 * 1024 },
      );
      return parsePsOutput(stdout, limit);
    } catch {
      return [];
    }
  }

  async checkCapabilities(): Promise<HostControlCapabilities> {
    if (process.platform !== 'linux') {
      return {
        hostControlAvailable: false,
        fanControlSupported: false,
        reason: 'Host controls are only available on Linux (labserver).',
      };
    }
    try {
      await fs.access(this.socketPath);
      return {
        hostControlAvailable: true,
        fanControlSupported: true,
        reason: null,
      };
    } catch {
      return {
        hostControlAvailable: false,
        fanControlSupported: false,
        reason:
          'Host control helper not installed yet. Run `sudo ./ops/setup-host-helper.sh` once on labserver to enable fan & power controls.',
      };
    }
  }

  async executeHostControl(cmd: HostControlAction): Promise<HostControlResult> {
    const caps = await this.checkCapabilities();
    if (!caps.hostControlAvailable) {
      return {
        ok: false,
        message: caps.reason ?? 'Host control helper is unavailable.',
      };
    }

    return new Promise<HostControlResult>((resolve) => {
      const socket = net.createConnection({ path: this.socketPath });
      let settled = false;
      let raw = '';

      const finish = (result: HostControlResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      socket.setTimeout(8000, () => {
        finish({ ok: false, message: 'Host control helper timed out.' });
      });

      socket.on('connect', () => {
        socket.end(`${JSON.stringify(cmd)}\n`);
      });

      socket.on('data', (chunk) => {
        raw += chunk.toString('utf8');
      });

      socket.on('end', () => {
        try {
          const parsed = JSON.parse(raw.trim()) as Partial<HostControlResult>;
          if (parsed.ok && cmd.action === 'fan') {
            this.lastKnownFanMode = cmd.level;
          } else if (parsed.ok && parsed.currentFanMode) {
            this.lastKnownFanMode = parsed.currentFanMode;
          }
          finish({
            ok: Boolean(parsed.ok),
            message:
              typeof parsed.message === 'string' && parsed.message.length > 0
                ? parsed.message
                : parsed.ok
                  ? 'Command completed.'
                  : 'Command failed.',
            appliedLevel: parsed.appliedLevel,
            currentFanMode: parsed.currentFanMode ?? this.lastKnownFanMode ?? undefined,
          });
        } catch {
          finish({ ok: false, message: 'Invalid response from host control helper.' });
        }
      });

      socket.on('error', (err) => {
        finish({
          ok: false,
          message: `Could not reach host control helper: ${err.message}`,
        });
      });
    });
  }
}
