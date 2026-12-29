export type ProviderType = 'codex' | 'claude' | 'antigravity';

export interface AccountProfile {
  id: string;
  provider: ProviderType;
  name: string;
  /**
   * Diretório do perfil local (ex: CODEX_HOME, CLAUDE_CONFIG_DIR, ANTIGRAVITY_DATA_DIR).
   * Nenhuma credencial, token OAuth ou cookie é lido deste diretório.
   */
  profilePath: string;
  enabled: boolean;
  createdAt: number;
}

export type QuotaWindowId = 'five_hour' | 'seven_day' | 'summary';

export interface QuotaWindow {
  id: QuotaWindowId;
  label: string;
  /** Percentual usado (0-100), ou null quando a fonte oficial informa apenas tokens ou resumo. */
  usedPercent: number | null;
  /** Timestamp Unix em milissegundos de quando a janela reseta. */
  resetsAt: number | null;
  /** Total de tokens observados localmente na janela (quando disponível). */
  tokensUsed?: number;
  /** Texto informativo (ex: Workspace Team / PAYG). */
  summaryText?: string;
}

export type SnapshotStatus = 'ok' | 'waiting' | 'error' | 'cooldown';

export interface QuotaSnapshot {
  accountId: string;
  provider: ProviderType;
  status: SnapshotStatus;
  /** Origem oficial dos dados (ex: "rollout.jsonl", "statusLine", "logs locais", "agy usage --json"). */
  source: string;
  windows: QuotaWindow[];
  updatedAt: number;
  lastError?: string;
  /** Timestamp Unix em milissegundos até o qual nova consulta sob demanda está em cooldown. */
  cooldownUntil?: number;
  /** Informação adicional sobre o estado do hook statusLine (apenas Claude). */
  hookInstalled?: boolean;
}

export type ThemeColor = 'obsidian' | 'midnight' | 'violet' | 'emerald' | 'amber';

export interface AppSettings {
  launchAtStartup: boolean;
  /** Percentual para disparar notificação local do Windows (ex: 80), ou null se desativado. */
  alertThresholdPercent: number | null;
  showResetAccounts: boolean;
  /** Quando true, mantém apenas a moldura externa translúcida (cards ficam sempre opacos). */
  transparentMode: boolean;
  /** Paleta de cor do tema da janela e dos cards. */
  themeColor: ThemeColor;
}

export interface DiscoveredProfile {
  provider: ProviderType;
  suggestedName: string;
  profilePath: string;
  details: string;
  alreadyAdded: boolean;
}

export interface AppStatePayload {
  accounts: AccountProfile[];
  snapshots: Record<string, QuotaSnapshot>;
  settings: AppSettings;
  trayLevel: 'ok' | 'warn' | 'critical';
}

export interface HookInstallResult {
  ok: boolean;
  message: string;
  backupPath?: string;
  scriptPath?: string;
}

export interface IAUsageApi {
  getState: () => Promise<AppStatePayload>;
  refreshAll: () => Promise<AppStatePayload>;
  refreshAccount: (accountId: string) => Promise<AppStatePayload>;
  addAccount: (input: Omit<AccountProfile, 'id' | 'createdAt'>) => Promise<AppStatePayload>;
  updateAccount: (account: AccountProfile) => Promise<AppStatePayload>;
  deleteAccount: (accountId: string) => Promise<AppStatePayload>;
  discoverProfiles: () => Promise<DiscoveredProfile[]>;
  pickFolder: (defaultPath?: string) => Promise<string | null>;
  installClaudeHook: (accountId: string) => Promise<HookInstallResult>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppStatePayload>;
  onStateUpdated: (callback: (state: AppStatePayload) => void) => () => void;
  openExternal: (url: string) => Promise<void>;
  setContentHeight: (height: number) => Promise<void>;
  hideWindow: () => Promise<void>;
  quitApp: () => Promise<void>;
}
