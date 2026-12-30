import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountProfile, QuotaSnapshot, QuotaWindow } from './types';

export const CODEX_COOLDOWN_MS = 60_000;

interface CodexAppServerBucket {
  usedPercent?: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

interface CodexAppServerResult {
  rateLimits?: {
    primary?: CodexAppServerBucket | null;
    secondary?: CodexAppServerBucket | null;
  } | null;
}

interface CodexRateLimitBucket {
  used_percent?: number;
  window_minutes?: number;
  resets_at?: number;
}

interface CodexTokenCountPayload {
  type?: string;
  info?: {
    total_token_usage?: {
      input_tokens?: number;
      output_tokens?: number;
      total_tokens?: number;
    };
  };
  rate_limits?: {
    primary?: CodexRateLimitBucket | null;
    secondary?: CodexRateLimitBucket | null;
  } | null;
}

interface CodexRolloutEvent {
  timestamp?: string;
  type?: string;
  payload?: CodexTokenCountPayload;
}

export interface ParsedCodexUsage {
  windows: QuotaWindow[];
  eventTimestamp: number | null;
  totalTokens: number | null;
}

function toEpochMs(value: number | string | undefined | null): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Se vier em segundos Unix (< 10^11), converte para ms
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

function labelForCodexWindow(bucket: CodexRateLimitBucket, fallback: 'five_hour' | 'seven_day'): string {
  const mins = bucket.window_minutes;
  if (typeof mins === 'number') {
    if (mins >= 10000) return '7d';
    if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
    if (mins >= 60) return `${Math.round(mins / 60)}h`;
    if (mins > 0) return `${mins}m`;
  }
  return fallback === 'five_hour' ? '5h' : '7d';
}

/**
 * Parser puro para conteúdo JSONL de arquivos `rollout-*.jsonl` do Codex CLI.
 * Lê apenas eventos públicos `token_count` / `rate_limits`, sem tocar em `auth.json`.
 */
export function parseCodexRolloutContent(content: string): ParsedCodexUsage | null {
  const lines = content.split(/\r?\n/);
  let latestWithLimits: {
    rateLimits: NonNullable<CodexTokenCountPayload['rate_limits']>;
    totalTokens: number | null;
    timestamp: number | null;
  } | null = null;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (!line) continue;
    let parsed: CodexRolloutEvent;
    try {
      parsed = JSON.parse(line) as CodexRolloutEvent;
    } catch {
      continue;
    }

    if (parsed.type !== 'event_msg' || parsed.payload?.type !== 'token_count') continue;
    const rateLimits = parsed.payload.rate_limits;
    if (!rateLimits || (!rateLimits.primary && !rateLimits.secondary)) continue;

    const total = parsed.payload.info?.total_token_usage?.total_tokens;
    latestWithLimits = {
      rateLimits,
      totalTokens: typeof total === 'number' && Number.isFinite(total) ? total : null,
      timestamp: toEpochMs(parsed.timestamp),
    };
    break;
  }

  if (!latestWithLimits) return null;

  const windows: QuotaWindow[] = [];
  const { primary, secondary } = latestWithLimits.rateLimits;

  if (primary && typeof primary.used_percent === 'number') {
    const isWeekly = typeof primary.window_minutes === 'number' && primary.window_minutes >= 1440;
    const id = isWeekly ? 'seven_day' : 'five_hour';
    windows.push({
      id,
      label: labelForCodexWindow(primary, id),
      usedPercent: clampPercent(primary.used_percent),
      resetsAt: toEpochMs(primary.resets_at),
      tokensUsed: latestWithLimits.totalTokens ?? undefined,
    });
  }

  if (secondary && typeof secondary.used_percent === 'number') {
    const isShort = typeof secondary.window_minutes === 'number' && secondary.window_minutes < 1440;
    const id = isShort ? 'five_hour' : 'seven_day';
    windows.push({
      id,
      label: labelForCodexWindow(secondary, id),
      usedPercent: clampPercent(secondary.used_percent),
      resetsAt: toEpochMs(secondary.resets_at),
    });
  }

  if (windows.length === 0) return null;

  return {
    windows,
    eventTimestamp: latestWithLimits.timestamp,
    totalTokens: latestWithLimits.totalTokens,
  };
}

function collectRolloutFiles(dir: string, out: Array<{ filePath: string; mtimeMs: number }>): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRolloutFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(fullPath);
        out.push({ filePath: fullPath, mtimeMs: stat.mtimeMs });
      } catch {
        // Ignora arquivos inacessíveis
      }
    }
  }
}

function readTail(filePath: string, maxBytes = 512 * 1024): string {
  const stat = fs.statSync(filePath);
  const start = Math.max(0, stat.size - maxBytes);
  const length = stat.size - start;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, start);
    return buffer.toString('utf-8');
  } finally {
    fs.closeSync(fd);
  }
}

export function readCodexQuotaSnapshot(account: AccountProfile): QuotaSnapshot {
  const sessionsDir = path.join(account.profilePath, 'sessions');
  const now = Date.now();

  if (!account.profilePath || !fs.existsSync(account.profilePath)) {
    return {
      accountId: account.id,
      provider: 'codex',
      status: 'error',
      source: 'rollout.jsonl',
      windows: [],
      updatedAt: now,
      lastError: 'Pasta CODEX_HOME não encontrada.',
    };
  }

  if (!fs.existsSync(sessionsDir)) {
    return {
      accountId: account.id,
      provider: 'codex',
      status: 'waiting',
      source: 'rollout.jsonl',
      windows: [],
      updatedAt: now,
      lastError: 'Aguardando primeira sessão do Codex CLI nesta conta.',
    };
  }

  const files: Array<{ filePath: string; mtimeMs: number }> = [];
  collectRolloutFiles(sessionsDir, files);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  // Avalia até os 20 arquivos mais recentes para achar o último snapshot com rate_limits válido
  const candidates = files.slice(0, 20);
  for (const file of candidates) {
    try {
      const tail = readTail(file.filePath);
      const parsed = parseCodexRolloutContent(tail);
      if (parsed) {
        return {
          accountId: account.id,
          provider: 'codex',
          status: 'ok',
          source: 'rollout.jsonl',
          windows: parsed.windows,
          updatedAt: parsed.eventTimestamp ?? Math.round(file.mtimeMs),
        };
      }
    } catch {
      // Continua para o próximo arquivo
    }
  }

  return {
    accountId: account.id,
    provider: 'codex',
    status: 'waiting',
    source: 'rollout.jsonl',
    windows: [],
    updatedAt: now,
    lastError: 'Nenhum evento rate_limits encontrado nos logs recentes.',
  };
}

function labelForCodexMins(mins: number | undefined, fallback: 'five_hour' | 'seven_day'): string {
  if (typeof mins === 'number') {
    if (mins >= 10000) return '7d';
    if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
    if (mins >= 60) return `${Math.round(mins / 60)}h`;
    if (mins > 0) return `${mins}m`;
  }
  return fallback === 'five_hour' ? '5h' : '7d';
}

/**
 * Parser puro do retorno JSON-RPC oficial `account/rateLimits/read` do `codex app-server`.
 */
export function parseCodexAppServerRateLimits(result: unknown): QuotaWindow[] | null {
  if (!result || typeof result !== 'object') return null;
  const data = result as CodexAppServerResult;
  const rateLimits = data.rateLimits;
  if (!rateLimits || (!rateLimits.primary && !rateLimits.secondary)) return null;

  const windows: QuotaWindow[] = [];
  const { primary, secondary } = rateLimits;

  if (primary && typeof primary.usedPercent === 'number') {
    const isWeekly = typeof primary.windowDurationMins === 'number' && primary.windowDurationMins >= 1440;
    const id = isWeekly ? 'seven_day' : 'five_hour';
    windows.push({
      id,
      label: labelForCodexMins(primary.windowDurationMins, id),
      usedPercent: clampPercent(primary.usedPercent),
      resetsAt: toEpochMs(primary.resetsAt),
    });
  }

  if (secondary && typeof secondary.usedPercent === 'number') {
    const isShort = typeof secondary.windowDurationMins === 'number' && secondary.windowDurationMins < 1440;
    const id = isShort ? 'five_hour' : 'seven_day';
    windows.push({
      id,
      label: labelForCodexMins(secondary.windowDurationMins, id),
      usedPercent: clampPercent(secondary.usedPercent),
      resetsAt: toEpochMs(secondary.resetsAt),
    });
  }

  return windows.length > 0 ? windows : null;
}

export class CodexOnDemandAdapter {
  private readonly lastRunByAccount = new Map<string, number>();

  getCooldownUntil(accountId: string, nowMs: number = Date.now()): number | null {
    const lastRun = this.lastRunByAccount.get(accountId);
    if (lastRun === undefined) return null;
    const until = lastRun + CODEX_COOLDOWN_MS;
    return until > nowMs ? until : null;
  }

  /**
   * Consulta ao vivo a cota oficial do Codex via `codex app-server` (JSON-RPC
   * `account/rateLimits/read`), respeitando cooldown mínimo de 60 segundos por conta.
   * Se o CLI falhar, recorre ao fallback local `rollout-*.jsonl`.
   */
  async fetchQuotaOnDemand(account: AccountProfile, previousSnapshot?: QuotaSnapshot): Promise<QuotaSnapshot> {
    const now = Date.now();
    const cooldownUntil = this.getCooldownUntil(account.id, now);
    if (cooldownUntil !== null) {
      if (previousSnapshot && previousSnapshot.windows.length > 0) {
        return {
          ...previousSnapshot,
          status: 'cooldown',
          cooldownUntil,
        };
      }
      return {
        accountId: account.id,
        provider: 'codex',
        status: 'cooldown',
        source: 'codex app-server',
        windows: [],
        updatedAt: now,
        cooldownUntil,
        lastError: 'Aguarde o cooldown antes de consultar novamente.',
      };
    }

    this.lastRunByAccount.set(account.id, now);
    const nextCooldownUntil = now + CODEX_COOLDOWN_MS;
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (account.profilePath.trim()) {
      env.CODEX_HOME = account.profilePath.trim();
    }

    return new Promise((resolve) => {
      let stdoutBuf = '';
      let settled = false;
      let initSent = false;

      let child: ReturnType<typeof spawn> | null = null;
      const cleanup = () => {
        if (child && !child.killed) {
          try {
            child.kill();
          } catch {
            // Ignora
          }
        }
      };

      const finish = (snap: QuotaSnapshot) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        cleanup();
        resolve(snap);
      };

      const fallback = (reason: string) => {
        const local = readCodexQuotaSnapshot(account);
        if (local.windows.length > 0) {
          finish({
            ...local,
            cooldownUntil: nextCooldownUntil,
          });
          return;
        }
        finish({
          accountId: account.id,
          provider: 'codex',
          status: 'error',
          source: previousSnapshot?.source ?? 'codex app-server',
          windows: previousSnapshot?.windows ?? [],
          updatedAt: previousSnapshot?.updatedAt ?? now,
          cooldownUntil: nextCooldownUntil,
          lastError: reason,
        });
      };

      const timeout = setTimeout(() => {
        fallback('Tempo esgotado ao consultar `codex app-server`.');
      }, 12_000);

      try {
        child = spawn('codex', ['app-server'], {
          env,
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
          shell: process.platform === 'win32',
        });
      } catch {
        fallback('CLI oficial `codex` não encontrado no PATH.');
        return;
      }

      child.on('error', () => {
        fallback('CLI oficial `codex` não encontrado no PATH.');
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf-8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let msg: { id?: number; result?: unknown; error?: { message?: string } };
          try {
            msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
          } catch {
            continue;
          }

          if (msg.id === 1 && !initSent) {
            initSent = true;
            try {
              child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
              child?.stdin?.write(
                `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: {} })}\n`,
              );
            } catch {
              fallback('Falha ao enviar consulta ao `codex app-server`.');
            }
          } else if (msg.id === 2) {
            const windows = parseCodexAppServerRateLimits(msg.result);
            if (windows) {
              finish({
                accountId: account.id,
                provider: 'codex',
                status: 'ok',
                source: 'codex app-server',
                windows,
                updatedAt: Date.now(),
                cooldownUntil: nextCooldownUntil,
              });
            } else {
              fallback(msg.error?.message ?? 'Resposta inesperada de `account/rateLimits/read`.');
            }
          }
        }
      });

      child.on('close', () => {
        if (!settled) {
          fallback('Não foi possível obter cotas ao vivo do `codex app-server`.');
        }
      });

      try {
        child.stdin?.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'ai-usage-tracker', version: '0.1.1' } },
          })}\n`,
        );
      } catch {
        fallback('Falha ao inicializar `codex app-server`.');
      }
    });
  }
}
