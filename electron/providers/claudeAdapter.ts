import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { AccountProfile, HookInstallResult, QuotaSnapshot, QuotaWindow } from './types';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const CLAUDE_COOLDOWN_MS = 60_000;

interface ClaudeRateLimitWindow {
  utilization?: number;
  resetsAt?: number;
  status?: string;
}

interface ClaudeRateLimitEvent {
  type?: string;
  written_at?: string;
  rate_limit_info?: {
    rateLimitType?: string;
    utilization?: number;
    resetsAt?: number;
    unifiedWindows?: {
      five_hour?: ClaudeRateLimitWindow;
      seven_day?: ClaudeRateLimitWindow;
    };
  };
}

interface ClaudeStatusLinePayload {
  model?: {
    display_name?: string;
    id?: string;
  };
  rate_limits?: {
    five_hour?: {
      used_percentage?: number;
      resets_at?: number;
    };
    seven_day?: {
      used_percentage?: number;
      resets_at?: number;
    };
  };
  cost?: {
    total_cost_usd?: number;
  };
  _capturedAt?: number;
}

interface ClaudeJsonlEntry {
  timestamp?: string;
  requestId?: string;
  message?: {
    id?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    };
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

function toEpochMs(value: number | string | undefined | null): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Number(value.toFixed(1))));
}

/**
 * Parser puro para eventos oficiais `rate_limit_event` emitidos pelo `claude` CLI
 * (`--output-format stream-json --verbose`) ou registrados em arquivos JSONL.
 */
export function parseClaudeRateLimitEvent(entry: unknown): {
  windows: QuotaWindow[];
  updatedAt: number;
} | null {
  if (!entry || typeof entry !== 'object') return null;
  const ev = entry as ClaudeRateLimitEvent;
  if (ev.type !== 'rate_limit_event' || !ev.rate_limit_info) return null;

  const info = ev.rate_limit_info;
  const windows: QuotaWindow[] = [];

  if (info.unifiedWindows) {
    const five = info.unifiedWindows.five_hour;
    if (five && typeof five.utilization === 'number' && Number.isFinite(five.utilization)) {
      windows.push({
        id: 'five_hour',
        label: '5h',
        usedPercent: clampPercent(five.utilization * 100),
        resetsAt: toEpochMs(five.resetsAt),
      });
    }

    const week = info.unifiedWindows.seven_day;
    if (week && typeof week.utilization === 'number' && Number.isFinite(week.utilization)) {
      windows.push({
        id: 'seven_day',
        label: '7d',
        usedPercent: clampPercent(week.utilization * 100),
        resetsAt: toEpochMs(week.resetsAt),
      });
    }
  } else if (typeof info.utilization === 'number' && Number.isFinite(info.utilization)) {
    const isWeekly = info.rateLimitType === 'seven_day';
    windows.push({
      id: isWeekly ? 'seven_day' : 'five_hour',
      label: isWeekly ? '7d' : '5h',
      usedPercent: clampPercent(info.utilization * 100),
      resetsAt: toEpochMs(info.resetsAt),
    });
  }

  if (windows.length === 0) return null;
  return {
    windows,
    updatedAt: toEpochMs(ev.written_at) ?? Date.now(),
  };
}

export function parseClaudeRateLimitEventStream(raw: string): {
  windows: QuotaWindow[];
  updatedAt: number;
} | null {
  const lines = raw.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i]?.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const res = parseClaudeRateLimitEvent(parsed);
    if (res) return res;
  }
  return null;
}

/**
 * Parser puro do snapshot salvo pelo hook oficial `statusLine` do Claude Code.
 */
export function parseClaudeStatusLineSnapshot(raw: string): {
  windows: QuotaWindow[];
  updatedAt: number;
} | null {
  let payload: ClaudeStatusLinePayload;
  try {
    payload = JSON.parse(raw) as ClaudeStatusLinePayload;
  } catch {
    return null;
  }

  const rateLimits = payload.rate_limits;
  if (!rateLimits) return null;

  const windows: QuotaWindow[] = [];
  if (rateLimits.five_hour && typeof rateLimits.five_hour.used_percentage === 'number') {
    windows.push({
      id: 'five_hour',
      label: '5h',
      usedPercent: clampPercent(rateLimits.five_hour.used_percentage),
      resetsAt: toEpochMs(rateLimits.five_hour.resets_at),
    });
  }

  if (rateLimits.seven_day && typeof rateLimits.seven_day.used_percentage === 'number') {
    windows.push({
      id: 'seven_day',
      label: '7d',
      usedPercent: clampPercent(rateLimits.seven_day.used_percentage),
      resetsAt: toEpochMs(rateLimits.seven_day.resets_at),
    });
  }

  if (windows.length === 0) return null;

  return {
    windows,
    updatedAt: toEpochMs(payload._capturedAt) ?? Date.now(),
  };
}

function applyTokenUsageEntry(
  entry: ClaudeJsonlEntry,
  fiveHourCutoff: number,
  sevenDayCutoff: number,
  dedupeById: Map<string, { tokens: number; inFiveHour: boolean }>,
  acc: { fiveHourTokens: number; sevenDayTokens: number; latestTimestamp: number | null },
): void {
  const usage = entry.message?.usage ?? entry.usage;
  if (!usage) return;

  const ts = toEpochMs(entry.timestamp);
  if (ts === null || ts < sevenDayCutoff) return;

  const tokens =
    (usage.input_tokens ?? 0) +
    (usage.output_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);

  if (tokens <= 0) return;

  const inFiveHour = ts >= fiveHourCutoff;
  const dedupeKey = entry.requestId ?? entry.message?.id;

  if (dedupeKey) {
    const prev = dedupeById.get(dedupeKey);
    if (prev) {
      if (tokens <= prev.tokens && prev.inFiveHour === inFiveHour) return;
      const nextTokens = Math.max(prev.tokens, tokens);
      const nextInFiveHour = prev.inFiveHour || inFiveHour;
      acc.sevenDayTokens += nextTokens - prev.tokens;
      if (nextInFiveHour && !prev.inFiveHour) {
        acc.fiveHourTokens += nextTokens;
      } else if (nextInFiveHour) {
        acc.fiveHourTokens += nextTokens - prev.tokens;
      }
      dedupeById.set(dedupeKey, { tokens: nextTokens, inFiveHour: nextInFiveHour });
    } else {
      dedupeById.set(dedupeKey, { tokens, inFiveHour });
      acc.sevenDayTokens += tokens;
      if (inFiveHour) acc.fiveHourTokens += tokens;
    }
  } else {
    acc.sevenDayTokens += tokens;
    if (inFiveHour) acc.fiveHourTokens += tokens;
  }

  if (acc.latestTimestamp === null || ts > acc.latestTimestamp) {
    acc.latestTimestamp = ts;
  }
}

/**
 * Soma tokens locais em janelas móveis de 5h e 7d a partir do conteúdo JSONL
 * de sessões do Claude Code (`<CLAUDE_CONFIG_DIR>/projects/**\/*.jsonl`).
 * Deduplica chunks de streaming que compartilham o mesmo `requestId`/`message.id`.
 */
export function aggregateClaudeJsonlTokens(
  contents: string[],
  nowMs: number = Date.now(),
): { fiveHourTokens: number; sevenDayTokens: number; latestTimestamp: number | null } {
  const acc = { fiveHourTokens: 0, sevenDayTokens: 0, latestTimestamp: null as number | null };
  const fiveHourCutoff = nowMs - FIVE_HOURS_MS;
  const sevenDayCutoff = nowMs - SEVEN_DAYS_MS;

  for (const content of contents) {
    const dedupeById = new Map<string, { tokens: number; inFiveHour: boolean }>();
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let entry: ClaudeJsonlEntry;
      try {
        entry = JSON.parse(trimmed) as ClaudeJsonlEntry;
      } catch {
        continue;
      }
      applyTokenUsageEntry(entry, fiveHourCutoff, sevenDayCutoff, dedupeById, acc);
    }
  }

  return acc;
}

function collectRecentJsonlFiles(
  dir: string,
  cutoffMs: number,
  out: Array<{ filePath: string; mtimeMs: number }>,
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRecentJsonlFiles(fullPath, cutoffMs, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs >= cutoffMs) {
          out.push({ filePath: fullPath, mtimeMs: stat.mtimeMs });
        }
      } catch {
        // Ignora
      }
    }
  }
}

async function aggregateClaudeJsonlFileStream(
  filePath: string,
  fiveHourCutoff: number,
  sevenDayCutoff: number,
  acc: {
    fiveHourTokens: number;
    sevenDayTokens: number;
    latestTimestamp: number | null;
    latestRateLimit: { windows: QuotaWindow[]; updatedAt: number } | null;
  },
): Promise<void> {
  return new Promise((resolve) => {
    let stream: fs.ReadStream | null = null;
    try {
      stream = fs.createReadStream(filePath, { encoding: 'utf-8' });
    } catch {
      resolve();
      return;
    }

    const dedupeById = new Map<string, { tokens: number; inFiveHour: boolean }>();
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let entry: ClaudeJsonlEntry & ClaudeRateLimitEvent;
      try {
        entry = JSON.parse(trimmed) as ClaudeJsonlEntry & ClaudeRateLimitEvent;
      } catch {
        return;
      }
      if (entry.type === 'rate_limit_event') {
        const rlData = parseClaudeRateLimitEvent(entry);
        if (rlData && (!acc.latestRateLimit || rlData.updatedAt >= acc.latestRateLimit.updatedAt)) {
          acc.latestRateLimit = rlData;
        }
        return;
      }
      applyTokenUsageEntry(entry, fiveHourCutoff, sevenDayCutoff, dedupeById, acc);
    });

    const finish = () => {
      rl.close();
      resolve();
    };
    rl.on('close', () => resolve());
    stream.on('error', finish);
  });
}

export function getClaudeSnapshotPath(snapshotsDir: string, accountId: string): string {
  const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(snapshotsDir, `claude-${safeId}.json`);
}

export function isClaudeHookInstalled(profilePath: string, accountId: string): boolean {
  try {
    const settingsPath = path.join(profilePath, 'settings.json');
    if (!fs.existsSync(settingsPath)) return false;
    const raw = fs.readFileSync(settingsPath, 'utf-8');
    const parsed = JSON.parse(raw) as { statusLine?: { command?: string } };
    const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return Boolean(parsed.statusLine?.command?.includes(`iausage-statusline-${safeId}`));
  } catch {
    return false;
  }
}

export async function readClaudeQuotaSnapshotAsync(
  account: AccountProfile,
  snapshotsDir: string,
): Promise<QuotaSnapshot> {
  const now = Date.now();
  const hookInstalled = isClaudeHookInstalled(account.profilePath, account.id);

  if (!account.profilePath || !fs.existsSync(account.profilePath)) {
    return {
      accountId: account.id,
      provider: 'claude',
      status: 'error',
      source: 'logs locais',
      windows: [],
      updatedAt: now,
      hookInstalled,
      lastError: 'Pasta CLAUDE_CONFIG_DIR não encontrada.',
    };
  }

  // Fonte 1: Snapshot do hook oficial statusLine (percentuais exatos da assinatura)
  const snapshotPath = getClaudeSnapshotPath(snapshotsDir, account.id);
  let statusLineData: { windows: QuotaWindow[]; updatedAt: number } | null = null;
  if (fs.existsSync(snapshotPath)) {
    try {
      const raw = fs.readFileSync(snapshotPath, 'utf-8');
      statusLineData = parseClaudeStatusLineSnapshot(raw);
    } catch {
      statusLineData = null;
    }
  }

  // Se já existe snapshot de % salvo (CLI ou hook statusLine), retorna instantaneamente (~2ms)
  // sem varrer os 60 arquivos .jsonl do disco.
  if (statusLineData) {
    return {
      accountId: account.id,
      provider: 'claude',
      status: 'ok',
      source: hookInstalled ? 'statusLine' : 'claude CLI',
      windows: statusLineData.windows,
      updatedAt: statusLineData.updatedAt,
      hookInstalled,
    };
  }

  // Fonte 2: Streaming linha a linha dos JSONLs locais (apenas quando não há snapshot de % ainda)
  const projectsDir = path.join(account.profilePath, 'projects');
  let tokenSummary: {
    fiveHourTokens: number;
    sevenDayTokens: number;
    latestTimestamp: number | null;
    latestRateLimit: { windows: QuotaWindow[]; updatedAt: number } | null;
  } | null = null;
  if (fs.existsSync(projectsDir)) {
    const files: Array<{ filePath: string; mtimeMs: number }> = [];
    collectRecentJsonlFiles(projectsDir, now - SEVEN_DAYS_MS, files);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const recentFiles = files.slice(0, 60);
    if (recentFiles.length > 0) {
      const acc = {
        fiveHourTokens: 0,
        sevenDayTokens: 0,
        latestTimestamp: null as number | null,
        latestRateLimit: null as { windows: QuotaWindow[]; updatedAt: number } | null,
      };
      const fiveHourCutoff = now - FIVE_HOURS_MS;
      const sevenDayCutoff = now - SEVEN_DAYS_MS;
      for (const file of recentFiles) {
        await aggregateClaudeJsonlFileStream(file.filePath, fiveHourCutoff, sevenDayCutoff, acc);
      }
      tokenSummary = acc;
    }
  }

  const bestPercentData = tokenSummary?.latestRateLimit ?? null;

  if (bestPercentData) {
    const windows = bestPercentData.windows.map((w) => {
      if (w.id === 'five_hour' && tokenSummary?.fiveHourTokens) {
        return { ...w, tokensUsed: tokenSummary.fiveHourTokens };
      }
      if (w.id === 'seven_day' && tokenSummary?.sevenDayTokens) {
        return { ...w, tokensUsed: tokenSummary.sevenDayTokens };
      }
      return w;
    });

    return {
      accountId: account.id,
      provider: 'claude',
      status: 'ok',
      source: 'rate_limit_event',
      windows,
      updatedAt: Math.max(bestPercentData.updatedAt, tokenSummary?.latestTimestamp ?? 0),
      hookInstalled,
    };
  }

  if (tokenSummary && tokenSummary.sevenDayTokens > 0) {
    return {
      accountId: account.id,
      provider: 'claude',
      status: 'ok',
      source: 'logs locais',
      windows: [
        {
          id: 'five_hour',
          label: '5h',
          usedPercent: null,
          resetsAt: null,
          tokensUsed: tokenSummary.fiveHourTokens,
          summaryText: 'Tokens (5h)',
        },
        {
          id: 'seven_day',
          label: '7d',
          usedPercent: null,
          resetsAt: null,
          tokensUsed: tokenSummary.sevenDayTokens,
          summaryText: 'Tokens acumulados (últimos 7d)',
        },
      ],
      updatedAt: tokenSummary.latestTimestamp ?? now,
      hookInstalled,
    };
  }

  return {
    accountId: account.id,
    provider: 'claude',
    status: 'waiting',
    source: hookInstalled ? 'statusLine' : 'logs locais',
    windows: [],
    updatedAt: now,
    hookInstalled,
    lastError: hookInstalled
      ? 'Hook statusLine ativo — aguardando primeira resposta do Claude Code.'
      : 'Sem sessões recentes. Use o Claude Code ou instale o hook statusLine.',
  };
}

/**
 * Mescla de forma segura o hook oficial `statusLine` em `<profilePath>/settings.json`,
 * fazendo backup do arquivo original e encadeando qualquer `statusLine` existente.
 */
export function mergeClaudeSettingsWithHook(
  existingSettings: Record<string, unknown>,
  scriptCommand: string,
  safeAccountId: string,
): { merged: Record<string, unknown>; previousCommand: string | null } {
  const currentStatusLine =
    existingSettings.statusLine && typeof existingSettings.statusLine === 'object'
      ? (existingSettings.statusLine as { type?: string; command?: string; refreshInterval?: number })
      : undefined;

  const existingCmd = typeof currentStatusLine?.command === 'string' ? currentStatusLine.command : null;
  const alreadyOurs = Boolean(existingCmd && existingCmd.includes(`iausage-statusline-${safeAccountId}`));
  const previousCommand = alreadyOurs ? null : existingCmd;

  const merged: Record<string, unknown> = {
    ...existingSettings,
    statusLine: {
      ...(currentStatusLine ?? {}),
      type: 'command',
      command: scriptCommand,
      refreshInterval: currentStatusLine?.refreshInterval ?? 60,
    },
  };

  return { merged, previousCommand };
}

export function installClaudeStatusLineHook(
  profilePath: string,
  accountId: string,
  snapshotsDir: string,
): HookInstallResult {
  try {
    if (!profilePath || !fs.existsSync(profilePath)) {
      return { ok: false, message: 'Pasta CLAUDE_CONFIG_DIR não encontrada.' };
    }

    fs.mkdirSync(snapshotsDir, { recursive: true });
    const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const settingsPath = path.join(profilePath, 'settings.json');
    const scriptPath = path.join(snapshotsDir, `iausage-statusline-${safeId}.cjs`);
    const outputJsonPath = getClaudeSnapshotPath(snapshotsDir, accountId);

    let existingSettings: Record<string, unknown> = {};
    let backupPath: string | undefined;

    if (fs.existsSync(settingsPath)) {
      const raw = fs.readFileSync(settingsPath, 'utf-8');
      existingSettings = JSON.parse(raw) as Record<string, unknown>;
      backupPath = `${settingsPath}.iausage.bak`;
      if (!fs.existsSync(backupPath)) {
        fs.writeFileSync(backupPath, raw, 'utf-8');
      }
    }

    const command = `node "${scriptPath}"`;
    const { merged, previousCommand } = mergeClaudeSettingsWithHook(existingSettings, command, safeId);

    // Script auxiliar minimalista: lê stdin do hook oficial statusLine, salva apenas rate_limits/model/cost
    const helperCode = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const OUTPUT_PATH = ${JSON.stringify(outputJsonPath)};
const PREVIOUS_CMD = ${JSON.stringify(previousCommand)};

let chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const input = Buffer.concat(chunks).toString('utf-8');
  try {
    const data = JSON.parse(input);
    if (data && data.rate_limits) {
      const payload = {
        rate_limits: data.rate_limits,
        model: data.model ? { display_name: data.model.display_name } : undefined,
        cost: data.cost ? { total_cost_usd: data.cost.total_cost_usd } : undefined,
        _capturedAt: Date.now(),
      };
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      const tmp = OUTPUT_PATH + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmp, OUTPUT_PATH);
    }
  } catch {}

  if (PREVIOUS_CMD) {
    try {
      const out = execSync(PREVIOUS_CMD, { input, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
      process.stdout.write(out);
      return;
    } catch {}
  }

  try {
    const d = JSON.parse(input);
    const five = d?.rate_limits?.five_hour?.used_percentage;
    const week = d?.rate_limits?.seven_day?.used_percentage;
    const parts = [];
    if (typeof five === 'number') parts.push('5h ' + Math.round(five) + '%');
    if (typeof week === 'number') parts.push('7d ' + Math.round(week) + '%');
    if (parts.length > 0) process.stdout.write(parts.join(' | '));
  } catch {}
});
`;

    fs.writeFileSync(scriptPath, helperCode, 'utf-8');
    fs.writeFileSync(settingsPath, JSON.stringify(merged, null, 2), 'utf-8');

    return {
      ok: true,
      message: previousCommand
        ? 'Hook instalado preservando sua statusLine anterior (backup salvo).'
        : 'Hook statusLine instalado com sucesso.',
      backupPath,
      scriptPath,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Falha ao configurar hook statusLine.',
    };
  }
}

function persistClaudeRateLimitsSnapshot(
  snapshotsDir: string,
  accountId: string,
  windows: QuotaWindow[],
  capturedAt: number,
): void {
  try {
    const five = windows.find((w) => w.id === 'five_hour');
    const week = windows.find((w) => w.id === 'seven_day');
    const payload: ClaudeStatusLinePayload = {
      rate_limits: {
        ...(five && five.usedPercent !== null
          ? {
              five_hour: {
                used_percentage: five.usedPercent,
                resets_at: five.resetsAt ? Math.round(five.resetsAt / 1000) : undefined,
              },
            }
          : {}),
        ...(week && week.usedPercent !== null
          ? {
              seven_day: {
                used_percentage: week.usedPercent,
                resets_at: week.resetsAt ? Math.round(week.resetsAt / 1000) : undefined,
              },
            }
          : {}),
      },
      _capturedAt: capturedAt,
    };
    const outPath = getClaudeSnapshotPath(snapshotsDir, accountId);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmp = `${outPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf-8');
    fs.renameSync(tmp, outPath);
  } catch {
    // Ignora falha ao persistir cache
  }
}

export class ClaudeOnDemandAdapter {
  private readonly lastRunByAccount = new Map<string, number>();

  getCooldownUntil(accountId: string, nowMs: number = Date.now()): number | null {
    const lastRun = this.lastRunByAccount.get(accountId);
    if (lastRun === undefined) return null;
    const until = lastRun + CLAUDE_COOLDOWN_MS;
    return until > nowMs ? until : null;
  }

  /**
   * Executa o CLI oficial `claude` sob demanda (clique do usuário) para capturar o
   * evento `rate_limit_event` (`unifiedWindows.five_hour` e `seven_day`), com
   * cooldown mínimo de 60 segundos por conta.
   */
  async fetchQuotaOnDemand(
    account: AccountProfile,
    snapshotsDir: string,
    previousSnapshot?: QuotaSnapshot,
  ): Promise<QuotaSnapshot> {
    const now = Date.now();
    const cooldownUntil = this.getCooldownUntil(account.id, now);
    if (cooldownUntil !== null) {
      if (previousSnapshot) {
        return {
          ...previousSnapshot,
          status: previousSnapshot.windows.length > 0 ? 'cooldown' : 'cooldown',
          cooldownUntil,
        };
      }
      return {
        accountId: account.id,
        provider: 'claude',
        status: 'cooldown',
        source: 'claude CLI',
        windows: [],
        updatedAt: now,
        cooldownUntil,
        lastError: 'Aguarde o cooldown antes de consultar novamente.',
      };
    }

    this.lastRunByAccount.set(account.id, now);
    const nextCooldownUntil = now + CLAUDE_COOLDOWN_MS;
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (account.profilePath.trim()) {
      env.CLAUDE_CONFIG_DIR = account.profilePath.trim();
    }

    const hookInstalled = isClaudeHookInstalled(account.profilePath, account.id);

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (snap: QuotaSnapshot) => {
        if (settled) return;
        settled = true;
        resolve(snap);
      };

      let child;
      try {
        child = spawn(
          'claude',
          ['-p', '.', '--model', 'haiku', '--max-turns', '1', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
          {
            env,
            cwd: os.tmpdir(),
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            shell: process.platform === 'win32',
          },
        );
      } catch {
        finish({
          accountId: account.id,
          provider: 'claude',
          status: 'error',
          source: previousSnapshot?.source ?? 'claude CLI',
          windows: previousSnapshot?.windows ?? [],
          updatedAt: previousSnapshot?.updatedAt ?? now,
          cooldownUntil: nextCooldownUntil,
          hookInstalled,
          lastError: 'CLI oficial `claude` não encontrado no PATH.',
        });
        return;
      }

      const timeout = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignora
        }
        finish({
          accountId: account.id,
          provider: 'claude',
          status: 'error',
          source: previousSnapshot?.source ?? 'claude CLI',
          windows: previousSnapshot?.windows ?? [],
          updatedAt: previousSnapshot?.updatedAt ?? now,
          cooldownUntil: nextCooldownUntil,
          hookInstalled,
          lastError: 'Tempo esgotado ao consultar `claude` CLI.',
        });
      }, 20_000);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf-8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf-8');
      });

      child.on('error', () => {
        clearTimeout(timeout);
        finish({
          accountId: account.id,
          provider: 'claude',
          status: 'error',
          source: previousSnapshot?.source ?? 'claude CLI',
          windows: previousSnapshot?.windows ?? [],
          updatedAt: previousSnapshot?.updatedAt ?? now,
          cooldownUntil: nextCooldownUntil,
          hookInstalled,
          lastError: 'CLI oficial `claude` não encontrado no PATH.',
        });
      });

      child.on('close', () => {
        clearTimeout(timeout);
        const parsed = parseClaudeRateLimitEventStream(stdout);
        if (parsed) {
          persistClaudeRateLimitsSnapshot(snapshotsDir, account.id, parsed.windows, parsed.updatedAt);

          // Mantém a contagem local de tokens se já existia
          const windows = parsed.windows.map((w) => {
            const prevWin = previousSnapshot?.windows.find((pw) => pw.id === w.id);
            return prevWin?.tokensUsed ? { ...w, tokensUsed: prevWin.tokensUsed } : w;
          });

          finish({
            accountId: account.id,
            provider: 'claude',
            status: 'ok',
            source: 'claude CLI',
            windows,
            updatedAt: parsed.updatedAt,
            cooldownUntil: nextCooldownUntil,
            hookInstalled,
          });
          return;
        }

        const errText = stderr.trim();
        let friendlyError = 'Resposta do `claude` CLI não trouxe `rate_limit_event`.';
        if (/not logged in|login|auth/i.test(errText)) {
          friendlyError = 'Conta não autenticada no CLI `claude`.';
        } else if (/not recognized|não é reconhecido|command not found/i.test(errText)) {
          friendlyError = 'CLI oficial `claude` não encontrado no PATH.';
        }

        finish({
          accountId: account.id,
          provider: 'claude',
          status: 'error',
          source: previousSnapshot?.source ?? 'claude CLI',
          windows: previousSnapshot?.windows ?? [],
          updatedAt: previousSnapshot?.updatedAt ?? now,
          cooldownUntil: nextCooldownUntil,
          hookInstalled,
          lastError: friendlyError,
        });
      });
    });
  }
}
