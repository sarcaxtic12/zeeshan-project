import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFmpAnalystConsensus } from '../adapters/market/fmpAnalyst.js';
import {
  parseDfRootOutput,
  parseNvidiaSmiCsv,
  parseProcStatCpuLine,
  parsePsOutput,
} from './hostHealthService.js';
import { handleCommand } from '../../../../ops/meridian-host-helper.mjs';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('hostHealthService parsers', () => {
  it('parseProcStatCpuLine parses valid cpu line and rejects malformed input', () => {
    expect(parseProcStatCpuLine('cpu  100 20 30 400 50 0 10 0 0 0')).toEqual({
      idle: 450,
      total: 610,
    });
    expect(parseProcStatCpuLine('cpu0 10 20 30 40')).toBeNull();
    expect(parseProcStatCpuLine('cpu 10 20 30')).toBeNull();
    expect(parseProcStatCpuLine('cpu 0 0 0 0')).toBeNull();
  });

  it('parseNvidiaSmiCsv parses utilization and VRAM percentage', () => {
    expect(parseNvidiaSmiCsv('42.54, 4096, 8192\n')).toEqual({
      gpuLoadPct: 42.5,
      vramUsedPct: 50,
    });
    expect(parseNvidiaSmiCsv('10, 0, 0')).toEqual({
      gpuLoadPct: 10,
      vramUsedPct: 0,
    });
    expect(parseNvidiaSmiCsv('')).toBeNull();
    expect(parseNvidiaSmiCsv('N/A, N/A, N/A')).toBeNull();
  });

  it('parsePsOutput parses top processes, converts RSS KB to MB, and applies limit', () => {
    const stdout = [
      '  PID COMMAND         %CPU   RSS',
      ' 1234 node            12.34 102400',
      ' invalid line',
      ' 5678 python3          3.5  51200',
      ' 9999 bash             0.1  2048',
    ].join('\n');

    expect(parsePsOutput(stdout, 2)).toEqual([
      { pid: 1234, name: 'node', cpuPct: 12.3, ramMb: 100 },
      { pid: 5678, name: 'python3', cpuPct: 3.5, ramMb: 50 },
    ]);
  });

  it('parseDfRootOutput parses df -B1 output and rejects invalid rows', () => {
    const stdout = [
      'Filesystem     1B-blocks        Used   Available Use% Mounted on',
      '/dev/sda1    10000000000  2500000000  7500000000  25% /',
    ].join('\n');

    expect(parseDfRootOutput(stdout)).toEqual({
      diskUsedBytes: 2500000000,
      diskTotalBytes: 10000000000,
      diskUsedPct: 25,
    });
    expect(parseDfRootOutput('Filesystem 1B-blocks Used')).toBeNull();
    expect(parseDfRootOutput('header\n/dev/sda1 0 0 0 0% /')).toBeNull();
  });
});

describe('fetchFmpAnalystConsensus', () => {
  it('returns provenance unavailable with zero network calls when apiKey is missing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await fetchFmpAnalystConsensus('NVDA', undefined);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      symbol: 'NVDA',
      source: 'FMP',
      provenance: 'unavailable',
      totalAnalysts: 0,
      ratingLabel: null,
      targetPriceUsd: null,
    });
  });
});

describe('meridian-host-helper handleCommand', () => {
  it('rejects unknown actions and invalid fan levels with ok: false', async () => {
    const unknown = await handleCommand({ action: 'exec_shell' });
    expect(unknown.ok).toBe(false);
    expect(unknown.message).toContain('Unsupported action');

    const badFan = await handleCommand({ action: 'fan', level: 'turbo; rm -rf /' });
    expect(badFan.ok).toBe(false);
    expect(badFan.message).toContain('Invalid fan level');

    const invalidPayload = await handleCommand(null);
    expect(invalidPayload.ok).toBe(false);
  });
});
