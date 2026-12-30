import { describe, expect, it } from 'vitest';
import {
  ANTIGRAVITY_COOLDOWN_MS,
  AntigravityAdapter,
  parseAntigravityUsageOutput,
} from '../electron/providers/antigravityAdapter';
import {
  aggregateClaudeJsonlTokens,
  mergeClaudeSettingsWithHook,
  parseClaudeRateLimitEventStream,
  parseClaudeStatusLineSnapshot,
} from '../electron/providers/claudeAdapter';
import {
  parseCodexAppServerRateLimits,
  parseCodexRolloutContent,
} from '../electron/providers/codexAdapter';
import { computeTrayLevel, shouldApplyPassiveSnapshot } from '../electron/providers/providerManager';
import type { AccountProfile, QuotaSnapshot } from '../electron/providers/types';

describe('codexAdapter - parseCodexRolloutContent', () => {
  it('extrai rate_limits mais recentes e ignora linhas malformadas', () => {
    const content = [
      'linha invalida {{{',
      JSON.stringify({
        timestamp: '2026-12-29T12:00:00Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { total_token_usage: { total_tokens: 1000 } },
          rate_limits: {
            primary: { used_percent: 12.3, window_minutes: 300, resets_at: 1800000000 },
            secondary: { used_percent: 30.0, window_minutes: 10080, resets_at: 1800500000 },
          },
        },
      }),
      JSON.stringify({
        timestamp: '2026-12-29T13:30:00Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { total_token_usage: { total_tokens: 4520 } },
          rate_limits: {
            primary: { used_percent: 34.6, window_minutes: 300, resets_at: 1800010000 },
            secondary: { used_percent: 58.2, window_minutes: 10080, resets_at: 1800500000 },
          },
        },
      }),
    ].join('\n');

    const parsed = parseCodexRolloutContent(content);
    expect(parsed).not.toBeNull();
    expect(parsed?.totalTokens).toBe(4520);
    expect(parsed?.windows).toHaveLength(2);
    expect(parsed?.windows[0]).toMatchObject({
      id: 'five_hour',
      label: '5h',
      usedPercent: 34.6,
      resetsAt: 1800010000 * 1000,
    });
    expect(parsed?.windows[1]).toMatchObject({
      id: 'seven_day',
      label: '7d',
      usedPercent: 58.2,
    });
  });

  it('retorna null quando não há eventos rate_limits', () => {
    const content = JSON.stringify({
      type: 'event_msg',
      payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 500 } } },
    });
    expect(parseCodexRolloutContent(content)).toBeNull();
  });

  it('interpreta retorno ao vivo do `codex app-server` (account/rateLimits/read)', () => {
    const result = {
      ordinaryUsageAllowed: false,
      rateLimits: {
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1798588890 },
        secondary: { usedPercent: 29, windowDurationMins: 10080, resetsAt: 1799157686 },
      },
    };
    const windows = parseCodexAppServerRateLimits(result);
    expect(windows).toHaveLength(2);
    expect(windows?.[0]).toMatchObject({
      id: 'five_hour',
      label: '5h',
      usedPercent: 100,
      resetsAt: 1798588890 * 1000,
    });
    expect(windows?.[1]).toMatchObject({
      id: 'seven_day',
      label: '7d',
      usedPercent: 29,
      resetsAt: 1799157686 * 1000,
    });
  });
});

describe('claudeAdapter', () => {
  it('faz parse do evento oficial rate_limit_event (stream-json)', () => {
    const stream = [
      JSON.stringify({ type: 'system', subtype: 'init' }),
      JSON.stringify({
        type: 'rate_limit_event',
        written_at: '2026-12-29T15:08:36.506Z',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: 1798570800,
          rateLimitType: 'five_hour',
          unifiedWindows: {
            five_hour: { utilization: 0.32, resetsAt: 1798570800, status: 'allowed' },
            seven_day: { utilization: 0.04, resetsAt: 1799157600, status: 'allowed' },
          },
        },
      }),
    ].join('\n');

    const parsed = parseClaudeRateLimitEventStream(stream);
    expect(parsed).not.toBeNull();
    expect(parsed?.windows).toHaveLength(2);
    expect(parsed?.windows[0]).toMatchObject({
      id: 'five_hour',
      label: '5h',
      usedPercent: 32,
      resetsAt: 1798570800 * 1000,
    });
    expect(parsed?.windows[1]).toMatchObject({
      id: 'seven_day',
      label: '7d',
      usedPercent: 4,
      resetsAt: 1799157600 * 1000,
    });
  });

  it('faz parse do snapshot gerado pelo hook oficial statusLine', () => {
    const raw = JSON.stringify({
      rate_limits: {
        five_hour: { used_percentage: 22.4, resets_at: 1798560000 },
        seven_day: { used_percentage: 65.1, resets_at: 1798900000 },
      },
      _capturedAt: 1798550000000,
    });

    const parsed = parseClaudeStatusLineSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.windows).toHaveLength(2);
    expect(parsed?.windows[0]).toMatchObject({ id: 'five_hour', usedPercent: 22.4 });
    expect(parsed?.windows[1]).toMatchObject({ id: 'seven_day', usedPercent: 65.1 });
  });

  it('agrega tokens das janelas móveis de 5h e 7d a partir de JSONL', () => {
    const now = Date.parse('2026-12-29T15:00:00Z');
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();

    const jsonl = [
      JSON.stringify({ timestamp: twoHoursAgo, message: { usage: { input_tokens: 100, output_tokens: 50 } } }),
      JSON.stringify({ timestamp: twoDaysAgo, message: { usage: { input_tokens: 1000, output_tokens: 200 } } }),
      JSON.stringify({ timestamp: tenDaysAgo, message: { usage: { input_tokens: 9999 } } }),
    ].join('\n');

    const agg = aggregateClaudeJsonlTokens([jsonl], now);
    expect(agg.fiveHourTokens).toBe(150);
    expect(agg.sevenDayTokens).toBe(1350);
  });

  it('mescla settings.json preservando statusLine anterior e outras chaves', () => {
    const existing = {
      theme: 'dark',
      statusLine: { type: 'command', command: 'echo custom', refreshInterval: 30 },
    };
    const { merged, previousCommand } = mergeClaudeSettingsWithHook(
      existing,
      'node "C:/tmp/iausage-statusline-acc1.cjs"',
      'acc1',
    );
    expect(previousCommand).toBe('echo custom');
    expect(merged.theme).toBe('dark');
    expect((merged.statusLine as { command: string }).command).toContain('iausage-statusline-acc1');
    expect((merged.statusLine as { refreshInterval: number }).refreshInterval).toBe(30);
  });
});

describe('antigravityAdapter', () => {
  it('interpreta JSON real de `agy usage --json` (command.data.groups)', () => {
    const raw = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.9579445719718933,
                  reset_time: '2027-01-02T17:48:46Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.9017783403396606,
                  reset_time: '2026-12-29T18:57:55Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1 },
                { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 },
              ],
            },
          ],
        },
      },
    });
    const windows = parseAntigravityUsageOutput(raw);
    expect(windows).toHaveLength(4);
    expect(windows?.[0]).toMatchObject({ id: 'five_hour', label: 'Gemini • 5h', usedPercent: 9.8 });
    expect(windows?.[1]).toMatchObject({ id: 'seven_day', label: 'Gemini • Semanal', usedPercent: 4.2 });
    expect(windows?.[2]).toMatchObject({ id: 'five_hour', label: 'Claude/GPT • 5h', usedPercent: 0 });
    expect(windows?.[3]).toMatchObject({ id: 'seven_day', label: 'Claude/GPT • Semanal', usedPercent: 0 });
  });

  it('interpreta JSON de conta pessoal (5h e semanal)', () => {
    const raw = JSON.stringify({
      quotas: {
        five_hour: { used_percent: 15, resets_at: 1798560000 },
        weekly: { remaining_percent: 72, resets_at: 1798900000 },
      },
    });
    const windows = parseAntigravityUsageOutput(raw);
    expect(windows).toHaveLength(2);
    expect(windows?.[0]).toMatchObject({ id: 'five_hour', label: '5h', usedPercent: 15 });
    expect(windows?.[1]).toMatchObject({ id: 'seven_day', label: 'Semanal', usedPercent: 28 });
  });

  it('interpreta resumo de Workspace Team/PAYG', () => {
    const raw = JSON.stringify({ summary: 'Gemini Teams Quota — Ativo' });
    const windows = parseAntigravityUsageOutput(raw);
    expect(windows).toHaveLength(1);
    expect(windows?.[0]).toMatchObject({ id: 'summary', summaryText: 'Gemini Teams Quota — Ativo' });
  });

  it('retorna null para saída vazia ou inválida', () => {
    expect(parseAntigravityUsageOutput('')).toBeNull();
    expect(parseAntigravityUsageOutput('not json')).toBeNull();
  });

  it('respeita cooldown de 60 segundos entre consultas sob demanda', async () => {
    const adapter = new AntigravityAdapter();
    const acc: AccountProfile = {
      id: 'agy-1',
      provider: 'antigravity',
      name: 'AGY Test',
      profilePath: '',
      enabled: true,
      createdAt: Date.now(),
    };
    const prev: QuotaSnapshot = {
      accountId: 'agy-1',
      provider: 'antigravity',
      status: 'ok',
      source: 'agy usage --json',
      windows: [{ id: 'five_hour', label: '5h', usedPercent: 20, resetsAt: null }],
      updatedAt: Date.now(),
    };
    // Simula execução anterior via acesso interno ao cooldown
    (adapter as unknown as { lastRunByAccount: Map<string, number> }).lastRunByAccount.set('agy-1', Date.now());
    const result = await adapter.fetchQuotaOnDemand(acc, prev);
    expect(result.status).toBe('cooldown');
    expect(result.cooldownUntil).toBeGreaterThan(Date.now());
    expect(ANTIGRAVITY_COOLDOWN_MS).toBe(60_000);
  });
});

describe('computeTrayLevel', () => {
  it('ignora janelas já expiradas ao calcular cor do ícone no tray', () => {
    const now = Date.now();
    const acc: AccountProfile = {
      id: '1',
      provider: 'codex',
      name: 'Codex',
      profilePath: 'C:/tmp',
      enabled: true,
      createdAt: now,
    };
    const expiredSnap: QuotaSnapshot = {
      accountId: '1',
      provider: 'codex',
      status: 'ok',
      source: 'rollout.jsonl',
      windows: [{ id: 'five_hour', label: '5h', usedPercent: 95, resetsAt: now - 10_000 }],
      updatedAt: now - 20_000,
    };
    expect(computeTrayLevel([acc], { '1': expiredSnap }, now)).toBe('ok');

    const activeWarn: QuotaSnapshot = {
      ...expiredSnap,
      windows: [{ id: 'five_hour', label: '5h', usedPercent: 78, resetsAt: now + 60_000 }],
    };
    expect(computeTrayLevel([acc], { '1': activeWarn }, now)).toBe('warn');
  });
});

describe('shouldApplyPassiveSnapshot', () => {
  const baseLive: QuotaSnapshot = {
    accountId: 'codex-1',
    provider: 'codex',
    status: 'ok',
    source: 'codex app-server',
    windows: [{ id: 'five_hour', label: '5h', usedPercent: 40, resetsAt: 2_000_000_000_000 }],
    updatedAt: 1_800_000_000_000,
  };

  it('não sobrescreve snapshot ao vivo mais recente com rollout.jsonl antigo', () => {
    const stalePassive: QuotaSnapshot = {
      ...baseLive,
      source: 'rollout.jsonl',
      windows: [{ id: 'five_hour', label: '5h', usedPercent: 95, resetsAt: 1_790_000_000_000 }],
      updatedAt: 1_790_000_000_000,
    };
    expect(shouldApplyPassiveSnapshot(baseLive, stalePassive)).toBe(false);
  });

  it('aplica leitura passiva quando o log local é mais recente', () => {
    const newerPassive: QuotaSnapshot = {
      ...baseLive,
      source: 'rollout.jsonl',
      updatedAt: 1_800_000_060_000,
    };
    expect(shouldApplyPassiveSnapshot(baseLive, newerPassive)).toBe(true);
  });

  it('não limpa snapshot válido com leitura passiva vazia', () => {
    const emptyPassive: QuotaSnapshot = {
      accountId: 'codex-1',
      provider: 'codex',
      status: 'waiting',
      source: 'rollout.jsonl',
      windows: [],
      updatedAt: 1_900_000_000_000,
    };
    expect(shouldApplyPassiveSnapshot(baseLive, emptyPassive)).toBe(false);
    expect(shouldApplyPassiveSnapshot(undefined, emptyPassive)).toBe(true);
  });
});
