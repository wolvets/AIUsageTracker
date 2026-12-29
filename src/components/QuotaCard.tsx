import React from 'react';
import { AlertCircle, Clock, Pencil, RefreshCw } from 'lucide-react';
import type { AccountProfile, QuotaSnapshot } from '../../electron/providers/types';
import { formatResetCountdown, formatTokens, getBarColor } from '../utils/format';
import { ProviderLogo } from './ProviderLogos';

interface QuotaCardProps {
  account: AccountProfile;
  snapshot?: QuotaSnapshot;
  nowMs: number;
  isRefreshing: boolean;
  onRefresh: (accountId: string) => void;
  onEdit: (account: AccountProfile) => void;
}

function splitAccountName(name: string): { title: string; tag: string | null } {
  const parts = name.split(/\s*[—–]\s*/);
  if (parts.length >= 2) {
    return { title: parts[0]!.trim(), tag: parts.slice(1).join(' · ').trim() };
  }
  return { title: name.trim(), tag: null };
}

export const QuotaCard: React.FC<QuotaCardProps> = ({
  account,
  snapshot,
  nowMs,
  isRefreshing,
  onRefresh,
  onEdit,
}) => {
  const status = snapshot?.status ?? 'waiting';
  const windows = snapshot?.windows ?? [];
  const cooldownSeconds =
    snapshot?.cooldownUntil && snapshot.cooldownUntil > nowMs
      ? Math.ceil((snapshot.cooldownUntil - nowMs) / 1000)
      : 0;
  const hasOnlyTokens =
    account.provider === 'claude' && windows.length > 0 && windows.every((w) => w.usedPercent === null);

  const { title, tag } = splitAccountName(account.name);

  return (
    <div className="group rounded-xl border border-white/[0.09] bg-[var(--ia-card-bg)] px-3.5 py-3 shadow-sm transition-colors hover:border-white/[0.14] hover:bg-[var(--ia-card-hover)]">
      {/* Cabeçalho */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProviderLogo provider={account.provider} />
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-[13px] font-medium tracking-[-0.01em] text-white/95">
              {title}
            </span>
            {tag && (
              <span className="shrink-0 text-[11.5px] font-normal text-white/45">{tag}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onRefresh(account.id)}
            disabled={isRefreshing || cooldownSeconds > 0}
            title={
              cooldownSeconds > 0
                ? `Aguarde ${cooldownSeconds}s`
                : account.provider === 'claude'
                  ? 'Atualizar cota (Claude CLI)'
                  : account.provider === 'codex'
                    ? 'Atualizar cota (Codex CLI)'
                    : 'Atualizar cota (Antigravity CLI)'
            }
            className={`flex h-6 w-6 items-center justify-center rounded-md text-white/50 transition hover:bg-white/[0.08] hover:text-white/90 disabled:cursor-not-allowed disabled:opacity-35 ${
              isRefreshing ? 'opacity-100' : 'opacity-60 group-hover:opacity-100'
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => onEdit(account)}
            title="Editar conta"
            className="flex h-6 w-6 items-center justify-center rounded-md text-white/45 opacity-45 transition hover:bg-white/[0.08] hover:text-white/90 group-hover:opacity-100"
          >
            <Pencil className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Barras de cota */}
      {windows.length > 0 ? (
        <div className="space-y-2.5">
          {windows.map((w) => {
            const isExpired = w.resetsAt !== null && w.resetsAt <= nowMs;
            const effectivePct = w.usedPercent === null ? null : isExpired ? 0 : w.usedPercent;
            const countdown = formatResetCountdown(w.resetsAt, nowMs);
            const tokText = formatTokens(w.tokensUsed);
            const barClass = effectivePct !== null ? getBarColor(w.id, effectivePct) : 'bg-white/25';

            return (
              <div key={`${w.id}-${w.label}`} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[11.5px] font-normal text-white/55">{w.label}</span>
                  <div className="flex shrink-0 items-baseline gap-2">
                    {countdown ? (
                      <span className="text-[11px] text-white/40 tabular-nums">{countdown}</span>
                    ) : w.summaryText && effectivePct === null ? (
                      <span className="text-[11px] text-white/40">{w.summaryText}</span>
                    ) : null}

                    {effectivePct !== null ? (
                      <span className="w-9 text-right text-[12px] font-semibold tracking-[-0.01em] text-white/95 tabular-nums">
                        {Math.round(effectivePct)}%
                      </span>
                    ) : tokText ? (
                      <span className="text-[12px] font-semibold text-white/90 tabular-nums">
                        {tokText}
                      </span>
                    ) : null}
                  </div>
                </div>

                {effectivePct !== null && (
                  <div className="h-[4px] w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${barClass}`}
                      style={{
                        width: `${Math.max(effectivePct > 0 ? 2 : 0, Math.min(100, effectivePct))}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex items-start gap-2 pt-0.5 text-[11.5px] text-white/50">
          {status === 'error' ? (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400/90" />
          ) : (
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/35" />
          )}
          <span className="leading-snug">
            {snapshot?.lastError ??
              (account.provider === 'antigravity' || account.provider === 'claude'
                ? 'Clique em atualizar (↻) para consultar a cota.'
                : 'Aguardando primeira sessão nesta conta.')}
          </span>
        </div>
      )}

      {hasOnlyTokens && (
        <div className="mt-2.5 text-[10.5px] text-white/40">
          Clique em ↻ para carregar o % da assinatura
        </div>
      )}

      {windows.length > 0 && status === 'error' && snapshot?.lastError && (
        <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-amber-300/85">
          <AlertCircle className="h-3 w-3 shrink-0" />
          <span className="truncate">{snapshot.lastError}</span>
        </div>
      )}

      {windows.length > 0 && cooldownSeconds > 0 && (
        <div className="mt-2 text-right text-[10px] text-white/35 tabular-nums">
          Cooldown {cooldownSeconds}s
        </div>
      )}
    </div>
  );
};
