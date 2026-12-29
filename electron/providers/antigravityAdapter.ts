import { execFile } from 'node:child_process';
import type { AccountProfile, QuotaSnapshot, QuotaWindow } from './types';

export const ANTIGRAVITY_COOLDOWN_MS = 60_000;

function toEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Number(value.toFixed(1))));
}

function extractPercent(obj: Record<string, unknown>): number | null {
  for (const key of ['usedPercent', 'used_percent', 'used_percentage', 'percentageUsed', 'percent_used']) {
    if (typeof obj[key] === 'number' && Number.isFinite(obj[key])) {
      return clampPercent(obj[key] as number);
    }
  }
  for (const key of ['remainingPercent', 'remaining_percent', 'remaining_percentage']) {
    if (typeof obj[key] === 'number' && Number.isFinite(obj[key])) {
      return clampPercent(100 - (obj[key] as number));
    }
  }
  if (typeof obj.used === 'number' && typeof obj.limit === 'number' && obj.limit > 0) {
    return clampPercent((obj.used / obj.limit) * 100);
  }
  return null;
}

function extractReset(obj: Record<string, unknown>): number | null {
  for (const key of ['resetsAt', 'resets_at', 'resetAt', 'reset_at', 'resetTime', 'reset_time']) {
    const ts = toEpochMs(obj[key]);
    if (ts !== null) return ts;
  }
  return null;
}

/**
 * Parser puro para a saída do comando oficial `agy usage --json`.
 * Aceita formatos de conta pessoal (5h/semanal) e resumos de Workspace Team/PAYG.
 */
export function parseAntigravityUsageOutput(raw: string): QuotaWindow[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;
  const windows: QuotaWindow[] = [];

  // Formato 0 (real `agy usage --json`): command.data.groups[].buckets[]
  const commandData =
    root.command && typeof root.command === 'object'
      ? ((root.command as Record<string, unknown>).data as Record<string, unknown> | undefined)
      : undefined;
  const groups = Array.isArray(commandData?.groups) ? commandData.groups : null;

  if (groups && groups.length > 0) {
    for (const rawGroup of groups) {
      if (!rawGroup || typeof rawGroup !== 'object') continue;
      const group = rawGroup as Record<string, unknown>;
      const groupName = String(group.name ?? 'Cota');
      const prefix = /gemini/i.test(groupName)
        ? 'Gemini'
        : /claude|gpt/i.test(groupName)
          ? 'Claude/GPT'
          : groupName;

      const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
      const sortedBuckets = [...rawBuckets].sort((a, b) => {
        const ao = (a ?? {}) as Record<string, unknown>;
        const bo = (b ?? {}) as Record<string, unknown>;
        const aIs5h = ao.window === '5h' || /5h/i.test(String(ao.id ?? ''));
        const bIs5h = bo.window === '5h' || /5h/i.test(String(bo.id ?? ''));
        return Number(bIs5h) - Number(aIs5h);
      });

      for (const rawBucket of sortedBuckets) {
        if (!rawBucket || typeof rawBucket !== 'object') continue;
        const bucket = rawBucket as Record<string, unknown>;
        const idStr = String(bucket.id ?? '');
        const winStr = String(bucket.window ?? '');
        const is5h = winStr === '5h' || /5h/i.test(idStr);
        const isWeekly = winStr === 'weekly' || /week/i.test(idStr);
        const suffix = is5h ? '5h' : isWeekly ? 'Semanal' : String(bucket.name ?? 'Cota');
        const label = groups.length > 1 ? `${prefix} • ${suffix}` : suffix;

        let usedPercent: number | null = extractPercent(bucket);
        if (
          usedPercent === null &&
          typeof bucket.remaining_fraction === 'number' &&
          Number.isFinite(bucket.remaining_fraction)
        ) {
          usedPercent = clampPercent((1 - bucket.remaining_fraction) * 100);
        }

        windows.push({
          id: is5h ? 'five_hour' : isWeekly ? 'seven_day' : 'summary',
          label,
          usedPercent,
          resetsAt: extractReset(bucket),
          summaryText: typeof bucket.description === 'string' ? bucket.description : undefined,
        });
      }
    }

    if (windows.length > 0) {
      return windows;
    }
  }

  // Formato 1: objetos nomeados (ex: five_hour / fiveHour / weekly / seven_day / quotas)
  const quotaContainer =
    (root.quotas && typeof root.quotas === 'object' ? (root.quotas as Record<string, unknown>) : null) ??
    (root.rate_limits && typeof root.rate_limits === 'object'
      ? (root.rate_limits as Record<string, unknown>)
      : null) ??
    (root.windows && typeof root.windows === 'object' && !Array.isArray(root.windows)
      ? (root.windows as Record<string, unknown>)
      : null) ??
    root;

  const fiveHourObj = (quotaContainer.five_hour ?? quotaContainer.fiveHour ?? quotaContainer.primary) as
    | Record<string, unknown>
    | undefined;
  if (fiveHourObj && typeof fiveHourObj === 'object') {
    const pct = extractPercent(fiveHourObj);
    if (pct !== null) {
      windows.push({
        id: 'five_hour',
        label: '5h',
        usedPercent: pct,
        resetsAt: extractReset(fiveHourObj),
      });
    }
  }

  const weeklyObj = (quotaContainer.weekly ??
    quotaContainer.seven_day ??
    quotaContainer.sevenDay ??
    quotaContainer.secondary) as Record<string, unknown> | undefined;
  if (weeklyObj && typeof weeklyObj === 'object') {
    const pct = extractPercent(weeklyObj);
    if (pct !== null) {
      windows.push({
        id: 'seven_day',
        label: 'Semanal',
        usedPercent: pct,
        resetsAt: extractReset(weeklyObj),
      });
    }
  }

  // Formato 2: array de pools / janelas (ex: { buckets: [...] } ou { pools: [...] } ou { windows: [...] })
  const listCandidate =
    (Array.isArray(root.buckets) ? root.buckets : null) ??
    (Array.isArray(root.pools) ? root.pools : null) ??
    (Array.isArray(root.windows) ? root.windows : null) ??
    (Array.isArray(root.quotas) ? root.quotas : null);

  if (windows.length === 0 && listCandidate) {
    for (const item of listCandidate) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawLabel = String(obj.label ?? obj.name ?? obj.window ?? obj.id ?? 'Cota');
      const pct = extractPercent(obj);
      const isShort = /5h|5[- ]?hour|primary|session/i.test(rawLabel);
      const isWeekly = /7d|week|semanal|secondary/i.test(rawLabel);
      windows.push({
        id: isShort ? 'five_hour' : isWeekly ? 'seven_day' : 'summary',
        label: isShort ? '5h' : isWeekly ? 'Semanal' : rawLabel,
        usedPercent: pct,
        resetsAt: extractReset(obj),
        summaryText: typeof obj.summary === 'string' ? obj.summary : undefined,
      });
    }
  }

  // Formato 3: resumo informativo (Workspace Team / PAYG / créditos)
  if (windows.length === 0) {
    const summaryText =
      (typeof root.summary === 'string' && root.summary) ||
      (typeof root.planSummary === 'string' && root.planSummary) ||
      (typeof root.tier === 'string' && `Plano: ${root.tier}`) ||
      (typeof root.plan === 'string' && `Plano: ${root.plan}`) ||
      (typeof root.message === 'string' && root.message) ||
      null;

    const topPct = extractPercent(root);
    if (topPct !== null || summaryText) {
      windows.push({
        id: 'summary',
        label: 'Cota',
        usedPercent: topPct,
        resetsAt: extractReset(root),
        summaryText: summaryText ?? undefined,
      });
    }
  }

  return windows.length > 0 ? windows : null;
}

export class AntigravityAdapter {
  private readonly lastRunByAccount = new Map<string, number>();

  getCooldownUntil(accountId: string, nowMs: number = Date.now()): number | null {
    const lastRun = this.lastRunByAccount.get(accountId);
    if (lastRun === undefined) return null;
    const until = lastRun + ANTIGRAVITY_COOLDOWN_MS;
    return until > nowMs ? until : null;
  }

  /**
   * Executa `agy usage --json` EXCLUSIVAMENTE sob demanda (clique do usuário)
   * respeitando cooldown mínimo de 60 segundos por conta.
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
          lastError: undefined,
        };
      }
      return {
        accountId: account.id,
        provider: 'antigravity',
        status: 'cooldown',
        source: 'agy usage --json',
        windows: [],
        updatedAt: now,
        cooldownUntil,
        lastError: 'Aguarde o cooldown antes de consultar novamente.',
      };
    }

    this.lastRunByAccount.set(account.id, now);
    const nextCooldownUntil = now + ANTIGRAVITY_COOLDOWN_MS;

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (account.profilePath.trim()) {
      env.ANTIGRAVITY_DATA_DIR = account.profilePath.trim();
    }

    return new Promise((resolve) => {
      execFile(
        'agy',
        ['usage', '--json'],
        { env, timeout: 15_000, windowsHide: true, shell: process.platform === 'win32' },
        (error, stdout, stderr) => {
          if (error) {
            const errCode = (error as NodeJS.ErrnoException).code;
            const errText = `${stderr || ''}\n${error.message}`.trim();
            let friendlyError = 'Não foi possível consultar `agy usage --json`.';

            if (errCode === 'ENOENT' || /not recognized|não é reconhecido|command not found/i.test(errText)) {
              friendlyError = 'CLI oficial `agy` não encontrado no PATH.';
            } else if (/api key/i.test(errText)) {
              friendlyError = 'Conta usando Gemini API Key — consulte cotas no Google AI Studio.';
            } else if (/sign in|login|unauth|not authenticated/i.test(errText)) {
              friendlyError = 'Conta não autenticada no CLI `agy`.';
            }

            resolve({
              accountId: account.id,
              provider: 'antigravity',
              status: 'error',
              source: 'agy usage --json',
              windows: previousSnapshot?.windows ?? [],
              updatedAt: previousSnapshot?.updatedAt ?? now,
              cooldownUntil: nextCooldownUntil,
              lastError: friendlyError,
            });
            return;
          }

          const windows = parseAntigravityUsageOutput(stdout);
          if (!windows) {
            resolve({
              accountId: account.id,
              provider: 'antigravity',
              status: 'error',
              source: 'agy usage --json',
              windows: previousSnapshot?.windows ?? [],
              updatedAt: previousSnapshot?.updatedAt ?? now,
              cooldownUntil: nextCooldownUntil,
              lastError: 'Resposta JSON inesperada de `agy usage --json`.',
            });
            return;
          }

          resolve({
            accountId: account.id,
            provider: 'antigravity',
            status: 'ok',
            source: 'agy usage --json',
            windows,
            updatedAt: Date.now(),
            cooldownUntil: nextCooldownUntil,
          });
        },
      );
    });
  }
}
