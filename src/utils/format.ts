export function formatResetCountdown(resetsAt: number | null, nowMs: number): string | null {
  if (resetsAt === null) return null;
  const diffMs = resetsAt - nowMs;
  if (diffMs <= 0) return 'resetado';

  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (totalHours < 24) {
    return mins > 0 ? `${totalHours}h ${mins}m` : `${totalHours}h`;
  }

  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours >= 6 ? `${days}d ${hours}h` : `${days}d`;
}

export function formatFreshness(updatedAt: number, nowMs: number): string {
  if (!updatedAt) return 'Aguardando uso';
  const diffSec = Math.max(0, Math.floor((nowMs - updatedAt) / 1000));
  if (diffSec < 45) return 'Atualizado agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `há ${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  return `há ${diffDays}d`;
}

export function formatTokens(tokens?: number): string | null {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B tok`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tok`;
  return `${tokens} tok`;
}

export function getBarColor(windowId: 'five_hour' | 'seven_day' | 'summary', percent: number): string {
  if (percent >= 90) return 'bg-rose-400';
  if (percent >= 70) return 'bg-amber-400';
  if (windowId === 'seven_day') return 'bg-sky-400';
  return 'bg-emerald-400';
}

export function getStatusDotColor(maxPercent: number | null, status: string): string {
  if (status === 'error') return 'bg-rose-400';
  if (status === 'waiting') return 'bg-white/30';
  if (maxPercent === null) return 'bg-sky-400';
  if (maxPercent >= 90) return 'bg-rose-400';
  if (maxPercent >= 70) return 'bg-amber-400';
  return 'bg-emerald-400';
}
