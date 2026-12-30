import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Settings } from 'lucide-react';
import type { AccountProfile, AppStatePayload, ProviderType } from '../electron/providers/types';
import { AccountsModal } from './components/AccountsModal';
import { QuotaCard } from './components/QuotaCard';
import { SettingsView } from './components/SettingsView';
import { formatFreshness, getStatusDotColor } from './utils/format';
import { getThemeStyle } from './utils/theme';

type ViewMode = 'dashboard' | 'accounts' | 'settings';
type FilterMode = 'all' | ProviderType;

const FILTER_TABS: Array<{ id: FilterMode; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude' },
  { id: 'antigravity', label: 'Antigravity' },
];

export default function App() {
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [view, setView] = useState<ViewMode>('dashboard');
  const [editingAccount, setEditingAccount] = useState<AccountProfile | null>(null);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingIds, setRefreshingIds] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const headerRef = useRef<HTMLElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void window.iaUsage.getState().then(setState);
    const unsubscribe = window.iaUsage.onStateUpdated((next) => setState(next));
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, []);

  // Ticker de 1s ativo apenas enquanto houver algum cooldown em andamento
  const hasActiveCooldown = useMemo(() => {
    if (!state) return false;
    return Object.values(state.snapshots).some(
      (s) => typeof s.cooldownUntil === 'number' && s.cooldownUntil > nowMs,
    );
  }, [state, nowMs]);

  useEffect(() => {
    if (!hasActiveCooldown) return;
    const cooldownTimer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(cooldownTimer);
  }, [hasActiveCooldown]);

  // Ajusta a altura do popover automaticamente para caber todas as contas visíveis
  useEffect(() => {
    if (!state) return;
    if (view !== 'dashboard') {
      void window.iaUsage.setContentHeight(560);
      return;
    }

    const measureAndResize = () => {
      const h =
        (headerRef.current?.offsetHeight ?? 0) +
        (tabsRef.current?.offsetHeight ?? 0) +
        (mainRef.current?.scrollHeight ?? 0) +
        (footerRef.current?.offsetHeight ?? 0) +
        2; // borda superior + inferior
      if (h > 100) {
        void window.iaUsage.setContentHeight(h);
      }
    };

    const raf = window.requestAnimationFrame(measureAndResize);
    const observer = new ResizeObserver(measureAndResize);
    if (mainRef.current) {
      for (const child of Array.from(mainRef.current.children)) {
        observer.observe(child);
      }
    }

    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [state, view, filter]);

  const filteredAccounts = useMemo(() => {
    if (!state) return [];
    return state.accounts.filter((a) => a.enabled && (filter === 'all' || a.provider === filter));
  }, [state, filter]);

  const latestUpdatedAt = useMemo(() => {
    if (!state) return 0;
    return Object.values(state.snapshots).reduce((max, s) => Math.max(max, s.updatedAt || 0), 0);
  }, [state]);

  const handleRefreshAll = async () => {
    setRefreshingAll(true);
    try {
      const next = await window.iaUsage.refreshAll();
      setState(next);
      setNowMs(Date.now());
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefreshAccount = async (accountId: string) => {
    setRefreshingIds((prev) => ({ ...prev, [accountId]: true }));
    try {
      const next = await window.iaUsage.refreshAccount(accountId);
      setState(next);
      setNowMs(Date.now());
    } finally {
      setRefreshingIds((prev) => ({ ...prev, [accountId]: false }));
    }
  };

  const footerDot =
    state?.trayLevel === 'critical'
      ? getStatusDotColor(95, 'ok')
      : state?.trayLevel === 'warn'
        ? getStatusDotColor(75, 'ok')
        : getStatusDotColor(20, 'ok');

  if (!state) {
    return (
      <div
        style={getThemeStyle('obsidian', true)}
        className="flex h-full items-center justify-center rounded-2xl border border-white/[0.11] bg-[var(--ia-shell-bg)] text-xs text-white/50"
      >
        Carregando...
      </div>
    );
  }

  return (
    <div
      style={getThemeStyle(state.settings.themeColor, state.settings.transparentMode)}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[var(--ia-shell-bg)] text-white/95"
    >
      {view === 'accounts' ? (
        <AccountsModal
          accounts={state.accounts}
          snapshots={state.snapshots}
          initialEditAccount={editingAccount}
          onClose={() => {
            setEditingAccount(null);
            setView('dashboard');
          }}
          onAdd={async (input) => setState(await window.iaUsage.addAccount(input))}
          onUpdate={async (account) => setState(await window.iaUsage.updateAccount(account))}
          onDelete={async (id) => setState(await window.iaUsage.deleteAccount(id))}
          onDiscover={() => window.iaUsage.discoverProfiles()}
          onPickFolder={(p) => window.iaUsage.pickFolder(p)}
          onInstallClaudeHook={async (id) => {
            const res = await window.iaUsage.installClaudeHook(id);
            setState(await window.iaUsage.getState());
            return res;
          }}
        />
      ) : view === 'settings' ? (
        <SettingsView
          settings={state.settings}
          onClose={() => setView('dashboard')}
          onUpdate={async (partial) => setState(await window.iaUsage.updateSettings(partial))}
          onQuit={() => void window.iaUsage.quitApp()}
        />
      ) : (
        <>
          {/* Header minimalista */}
          <header ref={headerRef} className="flex shrink-0 items-center justify-between px-4 pt-3.5 pb-2.5">
            <h1 className="text-[14.5px] font-semibold tracking-[-0.02em] text-white/95">
              AI Usage Tracker
            </h1>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={handleRefreshAll}
                disabled={refreshingAll}
                title="Atualizar todas"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-white/55 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingAccount(null);
                  setView('accounts');
                }}
                title="Adicionar ou gerenciar contas"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-white/55 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setView('settings')}
                title="Configurações"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-white/55 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Segmented filter */}
          <div ref={tabsRef} className="shrink-0 px-4 pb-3">
            <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[var(--ia-input-bg)] p-0.5">
              {FILTER_TABS.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
                      active
                        ? 'bg-[var(--ia-tab-active)] text-white shadow-sm'
                        : 'text-white/50 hover:text-white/85'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lista de Cards */}
          <main ref={mainRef} className="custom-scroll flex-1 space-y-2 overflow-y-auto px-4 pb-3">
            {filteredAccounts.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[var(--ia-card-bg)] px-4 py-8 text-center">
                <p className="text-[12.5px] font-medium text-white/80">
                  {state.accounts.length === 0
                    ? 'Nenhuma conta configurada'
                    : 'Nenhuma conta neste filtro'}
                </p>
                <p className="mt-1 text-[11px] text-white/45">
                  Adicione seus perfis do Codex, Claude ou Antigravity.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccount(null);
                    setView('accounts');
                  }}
                  className="mt-3 flex items-center gap-1.5 rounded-lg bg-white/[0.12] px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/[0.18]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar conta
                </button>
              </div>
            ) : (
              filteredAccounts.map((account) => (
                <QuotaCard
                  key={account.id}
                  account={account}
                  snapshot={state.snapshots[account.id]}
                  nowMs={nowMs}
                  isRefreshing={Boolean(refreshingIds[account.id] || refreshingAll)}
                  onRefresh={handleRefreshAccount}
                  onEdit={(acc) => {
                    setEditingAccount(acc);
                    setView('accounts');
                  }}
                />
              ))
            )}
          </main>

          {/* Footer minimalista */}
          <footer ref={footerRef} className="flex shrink-0 items-center justify-between border-t border-white/[0.06] px-4 py-2 text-[10.5px] text-white/40">
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${footerDot}`} />
              <span>{formatFreshness(latestUpdatedAt, nowMs)}</span>
            </div>
            <span className="tabular-nums text-white/30">
              {filteredAccounts.length}{' '}
              {filteredAccounts.length === 1 ? 'conta' : 'contas'}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
