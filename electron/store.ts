import fs from 'node:fs';
import path from 'node:path';
import type { AccountProfile, AppSettings, QuotaSnapshot } from './providers/types';

export interface PersistedData {
  accounts: AccountProfile[];
  snapshots: Record<string, QuotaSnapshot>;
  settings: AppSettings;
  /** Registra alertas já enviados no formato `${accountId}:${windowId}:${resetsAt}` para não spammar. */
  sentAlerts: string[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  launchAtStartup: false,
  alertThresholdPercent: 80,
  showResetAccounts: true,
  transparentMode: true,
  themeColor: 'obsidian',
};

function createEmptyData(): PersistedData {
  return {
    accounts: [],
    snapshots: {},
    settings: { ...DEFAULT_SETTINGS },
    sentAlerts: [],
  };
}

/**
 * Armazena apenas configurações de perfis (apelidos e caminhos de pastas) e snapshots de cota.
 * Nunca armazena senhas, cookies, chaves de API ou tokens OAuth.
 */
export class LocalStore {
  private readonly filePath: string;
  public readonly snapshotsDir: string;
  private data: PersistedData;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'iausage-store.json');
    this.snapshotsDir = path.join(userDataDir, 'snapshots');
    this.data = this.load();
  }

  private ensureDirs(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
  }

  private load(): PersistedData {
    try {
      this.ensureDirs();
      if (!fs.existsSync(this.filePath)) {
        return createEmptyData();
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedData>;
      return {
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
        snapshots: parsed.snapshots && typeof parsed.snapshots === 'object' ? parsed.snapshots : {},
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}),
        },
        sentAlerts: Array.isArray(parsed.sentAlerts) ? parsed.sentAlerts.slice(-200) : [],
      };
    } catch {
      return createEmptyData();
    }
  }

  private save(): void {
    try {
      this.ensureDirs();
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      console.error('[LocalStore] Erro ao salvar estado local:', err);
    }
  }

  getAccounts(): AccountProfile[] {
    return this.data.accounts;
  }

  setAccounts(accounts: AccountProfile[]): void {
    this.data.accounts = accounts;
    // Remove snapshots de contas deletadas
    const validIds = new Set(accounts.map((a) => a.id));
    for (const key of Object.keys(this.data.snapshots)) {
      if (!validIds.has(key)) {
        delete this.data.snapshots[key];
      }
    }
    this.save();
  }

  getSnapshots(): Record<string, QuotaSnapshot> {
    return this.data.snapshots;
  }

  setSnapshot(snapshot: QuotaSnapshot): void {
    this.data.snapshots[snapshot.accountId] = snapshot;
    this.save();
  }

  getSettings(): AppSettings {
    return this.data.settings;
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.data.settings = {
      ...this.data.settings,
      ...partial,
    };
    this.save();
    return this.data.settings;
  }

  hasAlertBeenSent(key: string): boolean {
    return this.data.sentAlerts.includes(key);
  }

  markAlertSent(key: string): void {
    if (!this.data.sentAlerts.includes(key)) {
      this.data.sentAlerts.push(key);
      if (this.data.sentAlerts.length > 200) {
        this.data.sentAlerts = this.data.sentAlerts.slice(-200);
      }
      this.save();
    }
  }
}
