import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';
import type { LocalStore } from '../store';
import { AntigravityAdapter } from './antigravityAdapter';
import {
  ClaudeOnDemandAdapter,
  readClaudeQuotaSnapshotAsync,
  getClaudeSnapshotPath,
} from './claudeAdapter';
import { CodexOnDemandAdapter, readCodexQuotaSnapshot } from './codexAdapter';
import type { AccountProfile, AppStatePayload, QuotaSnapshot } from './types';

export type AlertCallback = (title: string, body: string) => void;
export type StateChangeCallback = (state: AppStatePayload) => void;

export function shouldApplyPassiveSnapshot(
  previous: QuotaSnapshot | undefined,
  incoming: QuotaSnapshot,
): boolean {
  if (!previous || previous.windows.length === 0) return true;
  if (incoming.windows.length === 0) return false;
  return incoming.updatedAt >= previous.updatedAt;
}

export function computeTrayLevel(
  accounts: AccountProfile[],
  snapshots: Record<string, QuotaSnapshot>,
  nowMs: number = Date.now(),
): 'ok' | 'warn' | 'critical' {
  let maxPct = 0;

  for (const account of accounts) {
    if (!account.enabled) continue;
    const snap = snapshots[account.id];
    if (!snap) continue;
    for (const w of snap.windows) {
      if (w.usedPercent === null) continue;
      // Ignora janelas cujo horário de reset já passou
      if (w.resetsAt !== null && w.resetsAt <= nowMs) continue;
      if (w.usedPercent > maxPct) {
        maxPct = w.usedPercent;
      }
    }
  }

  if (maxPct >= 90) return 'critical';
  if (maxPct >= 70) return 'warn';
  return 'ok';
}

export class ProviderManager {
  private readonly store: LocalStore;
  private readonly antigravity = new AntigravityAdapter();
  private readonly claude = new ClaudeOnDemandAdapter();
  private readonly codex = new CodexOnDemandAdapter();
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly debounceTimers = new Map<string, NodeJS.Timeout>();
  private readonly onStateChange: StateChangeCallback;
  private readonly onAlert: AlertCallback;

  constructor(store: LocalStore, onStateChange: StateChangeCallback, onAlert: AlertCallback) {
    this.store = store;
    this.onStateChange = onStateChange;
    this.onAlert = onAlert;
  }

  start(): void {
    this.syncWatchers();
    setTimeout(() => {
      void this.refreshPassiveAccounts();
    }, 300);
  }

  stop(): void {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    for (const watcher of this.watchers.values()) {
      void watcher.close();
    }
    this.watchers.clear();
  }

  private schedulePassiveRefresh(account: AccountProfile): void {
    const existing = this.debounceTimers.get(account.id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.debounceTimers.delete(account.id);
      void this.refreshAccountPassive(account);
    }, 1000);
    this.debounceTimers.set(account.id, timer);
  }

  getState(): AppStatePayload {
    const accounts = this.store.getAccounts();
    const snapshots = this.store.getSnapshots();
    return {
      accounts,
      snapshots,
      settings: this.store.getSettings(),
      trayLevel: computeTrayLevel(accounts, snapshots),
    };
  }

  emitState(): void {
    this.onStateChange(this.getState());
  }

  syncWatchers(): void {
    const accounts = this.store.getAccounts().filter((a) => a.enabled);
    const activeIds = new Set(accounts.map((a) => a.id));

    for (const [id, watcher] of this.watchers.entries()) {
      if (!activeIds.has(id)) {
        void watcher.close();
        this.watchers.delete(id);
      }
    }

    for (const account of accounts) {
      if (this.watchers.has(account.id)) continue;
      try {
        if (account.provider === 'codex' && account.profilePath) {
          const sessionsDir = path.join(account.profilePath, 'sessions');
          if (!fs.existsSync(sessionsDir)) continue;
          const watcher = chokidar.watch(sessionsDir, {
            ignoreInitial: true,
            depth: 4,
            awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 150 },
          });
          watcher.on('add', () => this.schedulePassiveRefresh(account));
          watcher.on('change', () => this.schedulePassiveRefresh(account));
          watcher.on('error', () => {
            // Ignora erros transitórios de permissão/remoção do sistema de arquivos
          });
          this.watchers.set(account.id, watcher);
        } else if (account.provider === 'claude' && account.profilePath) {
          const watchTargets: string[] = [];
          const snapshotFile = getClaudeSnapshotPath(this.store.snapshotsDir, account.id);
          const projectsDir = path.join(account.profilePath, 'projects');
          if (fs.existsSync(path.dirname(snapshotFile))) watchTargets.push(path.dirname(snapshotFile));
          if (fs.existsSync(projectsDir)) watchTargets.push(projectsDir);
          if (watchTargets.length === 0) continue;

          const watcher = chokidar.watch(watchTargets, {
            ignoreInitial: true,
            depth: 3,
            awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 150 },
          });
          watcher.on('add', () => this.schedulePassiveRefresh(account));
          watcher.on('change', () => this.schedulePassiveRefresh(account));
          watcher.on('error', () => {
            // Ignora erros transitórios de permissão/remoção do sistema de arquivos
          });
          this.watchers.set(account.id, watcher);
        }
      } catch {
        // Ignora falha ao criar watcher para um perfil específico
      }
    }
  }

  private checkAndSendAlerts(account: AccountProfile, snapshot: QuotaSnapshot): void {
    const threshold = this.store.getSettings().alertThresholdPercent;
    if (threshold === null) return;
    const now = Date.now();

    for (const w of snapshot.windows) {
      if (w.usedPercent === null) continue;
      if (w.resetsAt !== null && w.resetsAt <= now) continue;
      if (w.usedPercent >= threshold) {
        const key = `${account.id}:${w.id}:${w.resetsAt ?? 'open'}`;
        if (!this.store.hasAlertBeenSent(key)) {
          this.store.markAlertSent(key);
          this.onAlert(
            `AI Usage Tracker — ${account.name}`,
            `Janela ${w.label} atingiu ${Math.round(w.usedPercent)}% da cota.`,
          );
        }
      }
    }
  }

  private saveSnapshot(account: AccountProfile, snapshot: QuotaSnapshot): void {
    this.store.setSnapshot(snapshot);
    this.checkAndSendAlerts(account, snapshot);
  }

  async refreshAccountPassive(account: AccountProfile): Promise<void> {
    if (!account.enabled) return;
    try {
      const previous = this.store.getSnapshots()[account.id];
      if (account.provider === 'codex') {
        const snap = readCodexQuotaSnapshot(account);
        if (shouldApplyPassiveSnapshot(previous, snap)) {
          this.saveSnapshot(account, snap);
          this.emitState();
        }
      } else if (account.provider === 'claude') {
        const snap = await readClaudeQuotaSnapshotAsync(account, this.store.snapshotsDir);
        if (shouldApplyPassiveSnapshot(previous, snap)) {
          this.saveSnapshot(account, snap);
          this.emitState();
        }
      }
    } catch (err) {
      console.error(`[ProviderManager] Erro ao atualizar ${account.name}:`, err);
    }
  }

  async refreshPassiveAccounts(): Promise<void> {
    for (const account of this.store.getAccounts()) {
      if (!account.enabled) continue;
      try {
        const previous = this.store.getSnapshots()[account.id];
        if (account.provider === 'codex') {
          const snap = readCodexQuotaSnapshot(account);
          if (shouldApplyPassiveSnapshot(previous, snap)) {
            this.saveSnapshot(account, snap);
          }
        } else if (account.provider === 'claude') {
          const snap = await readClaudeQuotaSnapshotAsync(account, this.store.snapshotsDir);
          if (shouldApplyPassiveSnapshot(previous, snap)) {
            this.saveSnapshot(account, snap);
          }
        }
      } catch (err) {
        console.error(`[ProviderManager] Erro ao atualizar ${account.name}:`, err);
      }
    }
    this.emitState();
  }

  async refreshAccount(accountId: string): Promise<AppStatePayload> {
    const account = this.store.getAccounts().find((a) => a.id === accountId);
    if (!account) return this.getState();

    try {
      if (account.provider === 'codex') {
        const previous = this.store.getSnapshots()[account.id];
        const snap = await this.codex.fetchQuotaOnDemand(account, previous);
        this.saveSnapshot(account, snap);
      } else if (account.provider === 'claude') {
        const previous = this.store.getSnapshots()[account.id];
        const snap = await this.claude.fetchQuotaOnDemand(account, this.store.snapshotsDir, previous);
        this.saveSnapshot(account, snap);
      } else if (account.provider === 'antigravity') {
        const previous = this.store.getSnapshots()[account.id];
        const snap = await this.antigravity.fetchQuotaOnDemand(account, previous);
        this.saveSnapshot(account, snap);
      }
    } catch (err) {
      console.error(`[ProviderManager] Erro ao atualizar conta ${account.name}:`, err);
    }

    const state = this.getState();
    this.onStateChange(state);
    return state;
  }

  async refreshAll(): Promise<AppStatePayload> {
    const accounts = this.store.getAccounts().filter((a) => a.enabled);

    // Atualiza todas as contas em paralelo e emite o estado assim que cada uma termina,
    // para que Codex/caches apareçam instantaneamente enquanto os CLIs respondem.
    const tasks = accounts.map(async (account) => {
      try {
        if (account.provider === 'codex') {
          const previous = this.store.getSnapshots()[account.id];
          const snap = await this.codex.fetchQuotaOnDemand(account, previous);
          this.saveSnapshot(account, snap);
          this.emitState();
        } else if (account.provider === 'claude') {
          const previous = this.store.getSnapshots()[account.id];
          const snap = await this.claude.fetchQuotaOnDemand(account, this.store.snapshotsDir, previous);
          this.saveSnapshot(account, snap);
          this.emitState();
        } else if (account.provider === 'antigravity') {
          const previous = this.store.getSnapshots()[account.id];
          const snap = await this.antigravity.fetchQuotaOnDemand(account, previous);
          this.saveSnapshot(account, snap);
          this.emitState();
        }
      } catch (err) {
        console.error(`[ProviderManager] Erro ao atualizar conta ${account.name}:`, err);
      }
    });

    await Promise.allSettled(tasks);
    const state = this.getState();
    this.onStateChange(state);
    return state;
  }
}
