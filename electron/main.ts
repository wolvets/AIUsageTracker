import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  screen,
  shell,
  Tray,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { installClaudeStatusLineHook } from './providers/claudeAdapter';
import { discoverLocalProfiles } from './providers/discovery';
import { ProviderManager } from './providers/providerManager';
import type { AccountProfile, AppSettings, AppStatePayload } from './providers/types';
import { LocalStore } from './store';

const POPOVER_WIDTH = 384;
const POPOVER_HEIGHT = 560;
const MIN_POPOVER_HEIGHT = 240;
const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.argv.includes('--dev'));
const startHidden = process.argv.includes('--hidden');

let tray: Tray | null = null;
let popoverWindow: BrowserWindow | null = null;
let store: LocalStore;
let manager: ProviderManager;
let currentTrayLevel: 'ok' | 'warn' | 'critical' = 'ok';
let currentPopoverHeight = POPOVER_HEIGHT;
let isQuitting = false;
let lastShownAt = 0;

function logError(context: string, err: unknown): void {
  try {
    const logPath = path.join(app.getPath('userData'), 'error.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const detail = err instanceof Error ? err.stack ?? err.message : String(err);
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${context}: ${detail}\n`, 'utf-8');
  } catch {
    // Evita falha recursiva ao logar
  }
}

process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
});

process.on('unhandledRejection', (reason) => {
  logError('unhandledRejection', reason);
});

/**
 * Gera um ícone PNG 32x32 em memória (sem dependências externas) com aro circular
 * estilo medidor de cota + ponto de status verde/âmbar/vermelho.
 */
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createTrayIcon(level: 'ok' | 'warn' | 'critical'): Electron.NativeImage {
  const size = 32;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const dotColor: [number, number, number] =
    level === 'critical' ? [244, 63, 94] : level === 'warn' ? [245, 158, 11] : [16, 185, 129];

  const cx = 15.5;
  const cy = 15.5;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      // Fundo arredondado escuro
      if (dist <= 14.5) {
        r = 22;
        g = 26;
        b = 34;
        a = dist > 13.5 ? Math.round((14.5 - dist) * 255) : 255;
      }

      // Arco de gauge interno (teal/branco)
      if (dist >= 7.6 && dist <= 11.2) {
        const angle = Math.atan2(dy, dx); // -PI..PI
        if (angle > -Math.PI * 0.85 && angle < Math.PI * 0.65) {
          r = dotColor[0];
          g = dotColor[1];
          b = dotColor[2];
          a = 255;
        } else {
          r = 71;
          g = 85;
          b = 105;
          a = 220;
        }
      }

      // Ponto de status no canto inferior direito
      const sdx = x - 24;
      const sdy = y - 24;
      const sdist = Math.hypot(sdx, sdy);
      if (sdist <= 5.2) {
        r = 17;
        g = 19;
        b = 24;
        a = 255;
      }
      if (sdist <= 3.8) {
        r = dotColor[0];
        g = dotColor[1];
        b = dotColor[2];
        a = 255;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  return nativeImage.createFromBuffer(png).resize({ width: 16, height: 16 });
}

function positionPopover(): void {
  if (!popoverWindow || !tray) return;
  const trayBounds = tray.getBounds();
  const hasValidBounds = trayBounds.width > 0 && trayBounds.height > 0;
  const display = hasValidBounds
    ? screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y })
    : screen.getPrimaryDisplay();
  const workArea = display.workArea;

  const maxHeight = Math.max(MIN_POPOVER_HEIGHT, workArea.height - 24);
  const height = Math.max(MIN_POPOVER_HEIGHT, Math.min(Math.round(currentPopoverHeight), maxHeight));

  let x = hasValidBounds
    ? Math.round(trayBounds.x + trayBounds.width / 2 - POPOVER_WIDTH / 2)
    : workArea.x + workArea.width - POPOVER_WIDTH - 12;
  let y = workArea.y + workArea.height - height - 12;

  // Garante que a janela fique sempre dentro da área visível
  x = Math.max(workArea.x + 8, Math.min(x, workArea.x + workArea.width - POPOVER_WIDTH - 8));
  y = Math.max(workArea.y + 8, Math.min(y, workArea.y + workArea.height - height - 8));

  popoverWindow.setBounds({ x, y, width: POPOVER_WIDTH, height }, false);
}

function togglePopover(): void {
  if (!popoverWindow) return;
  if (popoverWindow.isVisible()) {
    popoverWindow.hide();
  } else {
    showPopover();
    void manager.refreshPassiveAccounts();
  }
}

function showPopover(): void {
  if (!popoverWindow) return;
  lastShownAt = Date.now();
  positionPopover();
  popoverWindow.show();
  popoverWindow.focus();
}

function updateTrayVisuals(level: 'ok' | 'warn' | 'critical'): void {
  if (!tray) return;
  if (level !== currentTrayLevel) {
    currentTrayLevel = level;
    tray.setImage(createTrayIcon(level));
  }
  const label =
    level === 'critical'
      ? 'AI Usage Tracker — Atenção: cota próxima do limite'
      : level === 'warn'
        ? 'AI Usage Tracker — Uso elevado em uma ou mais contas'
        : 'AI Usage Tracker — Cotas normais';
  tray.setToolTip(label);
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const settings = store.getSettings();
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Abrir AI Usage Tracker', click: () => showPopover() },
    { label: 'Atualizar agora', click: () => void manager.refreshAll() },
    { type: 'separator' },
    {
      label: 'Iniciar com o Windows',
      type: 'checkbox',
      checked: settings.launchAtStartup,
      click: (menuItem) => {
        const updated = store.updateSettings({ launchAtStartup: menuItem.checked });
        applyStartupSetting(updated.launchAtStartup);
        manager.emitState();
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function applyStartupSetting(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      args: ['--hidden'],
    });
  } catch (err) {
    console.warn('[AI Usage Tracker] Falha ao configurar inicialização automática:', err);
  }
}

function pushStateToRenderer(state: AppStatePayload): void {
  updateTrayVisuals(state.trayLevel);
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.webContents.send('iausage:state-updated', state);
  }
}

function createWindow(): void {
  popoverWindow = new BrowserWindow({
    width: POPOVER_WIDTH,
    height: POPOVER_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: '#00000000',
    backgroundMaterial: store.getSettings().transparentMode !== false ? 'acrylic' : 'none',
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void popoverWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (isDev) {
    void popoverWindow.loadURL('http://localhost:5173');
  } else {
    void popoverWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  popoverWindow.on('blur', () => {
    // Evita fechamento instantâneo quando o clique vem do menu "^" do Windows 11
    if (Date.now() - lastShownAt < 250) return;
    if (popoverWindow && popoverWindow.isVisible() && !popoverWindow.webContents.isDevToolsOpened()) {
      popoverWindow.hide();
    }
  });

  popoverWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      popoverWindow?.hide();
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('iausage:get-state', () => manager.getState());
  ipcMain.handle('iausage:refresh-all', () => manager.refreshAll());
  ipcMain.handle('iausage:refresh-account', (_e, accountId: string) => manager.refreshAccount(accountId));

  ipcMain.handle(
    'iausage:add-account',
    (_e, input: Omit<AccountProfile, 'id' | 'createdAt'>) => {
      const account: AccountProfile = {
        ...input,
        id: crypto.randomUUID(),
        createdAt: Date.now(),
      };
      const accounts = [...store.getAccounts(), account];
      store.setAccounts(accounts);
      manager.syncWatchers();
      void manager.refreshAccountPassive(account);
      return manager.getState();
    },
  );

  ipcMain.handle('iausage:update-account', (_e, updated: AccountProfile) => {
    const accounts = store.getAccounts().map((a) => (a.id === updated.id ? updated : a));
    store.setAccounts(accounts);
    manager.syncWatchers();
    void manager.refreshPassiveAccounts();
    return manager.getState();
  });

  ipcMain.handle('iausage:delete-account', (_e, accountId: string) => {
    const accounts = store.getAccounts().filter((a) => a.id !== accountId);
    store.setAccounts(accounts);
    manager.syncWatchers();
    manager.emitState();
    return manager.getState();
  });

  ipcMain.handle('iausage:discover-profiles', () => discoverLocalProfiles(store.getAccounts()));

  ipcMain.handle('iausage:pick-folder', async (_e, defaultPath?: string) => {
    if (!popoverWindow) return null;
    const result = await dialog.showOpenDialog(popoverWindow, {
      title: 'Selecionar pasta de perfil',
      defaultPath: defaultPath || undefined,
      properties: ['openDirectory', 'showHiddenFiles'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle('iausage:install-claude-hook', async (_e, accountId: string) => {
    const account = store.getAccounts().find((a) => a.id === accountId && a.provider === 'claude');
    if (!account) {
      return { ok: false, message: 'Conta Claude Code não encontrada.' };
    }
    const res = installClaudeStatusLineHook(account.profilePath, account.id, store.snapshotsDir);
    if (res.ok) {
      await manager.refreshAccountPassive(account);
    }
    return res;
  });

  ipcMain.handle('iausage:update-settings', (_e, partial: Partial<AppSettings>) => {
    const updated = store.updateSettings(partial);
    if (typeof partial.launchAtStartup === 'boolean') {
      applyStartupSetting(updated.launchAtStartup);
      rebuildTrayMenu();
    }
    if (typeof partial.transparentMode === 'boolean' && popoverWindow && !popoverWindow.isDestroyed()) {
      try {
        popoverWindow.setBackgroundMaterial(updated.transparentMode ? 'acrylic' : 'none');
      } catch {
        // Ignora se o sistema operacional não suportar backgroundMaterial
      }
    }
    manager.emitState();
    return manager.getState();
  });

  ipcMain.handle('iausage:open-external', async (_e, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      const allowedHosts = new Set(['claude.ai', 'chatgpt.com', 'antigravity.google']);
      if (parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname)) {
        await shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignora URLs inválidas ou fora da allowlist oficial
    }
  });

  ipcMain.handle('iausage:set-content-height', (_e, requestedHeight: number) => {
    if (!popoverWindow || !tray || !Number.isFinite(requestedHeight)) return;
    const trayBounds = tray.getBounds();
    const hasValidBounds = trayBounds.width > 0 && trayBounds.height > 0;
    const display = hasValidBounds
      ? screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y })
      : screen.getPrimaryDisplay();
    const maxHeight = Math.max(MIN_POPOVER_HEIGHT, display.workArea.height - 24);
    const nextHeight = Math.max(MIN_POPOVER_HEIGHT, Math.min(Math.ceil(requestedHeight), maxHeight));
    if (Math.abs(nextHeight - currentPopoverHeight) >= 2) {
      currentPopoverHeight = nextHeight;
      positionPopover();
    }
  });

  ipcMain.handle('iausage:hide-window', () => {
    popoverWindow?.hide();
  });

  ipcMain.handle('iausage:quit-app', () => {
    isQuitting = true;
    app.quit();
  });
}

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showPopover();
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.wolvets.aiusagetracker');
    }
    nativeTheme.themeSource = 'dark';

    store = new LocalStore(app.getPath('userData'));

    // Deduplica entradas antigas do Antigravity padrão (.antigravity / .antigravity-ide / vazio)
    const currentAccounts = store.getAccounts();
    if (currentAccounts.length > 0) {
      const isLegacyDefaultAgy = (a: AccountProfile) => {
        if (a.provider !== 'antigravity') return false;
        const normalized = a.profilePath.trim().replace(/[\\/]+$/, '').toLowerCase();
        return (
          normalized === '' ||
          normalized.endsWith('\\.antigravity') ||
          normalized.endsWith('\\.antigravity-ide') ||
          normalized.endsWith('/.antigravity') ||
          normalized.endsWith('/.antigravity-ide')
        );
      };

      const hasEmptyAgy = currentAccounts.some(
        (a) => a.provider === 'antigravity' && a.profilePath.trim() === '',
      );
      let keptLegacyDefault = hasEmptyAgy;
      let changed = false;
      const cleanedAccounts: AccountProfile[] = [];

      for (const acc of currentAccounts) {
        if (isLegacyDefaultAgy(acc)) {
          if (acc.profilePath.trim() === '') {
            if (cleanedAccounts.some((c) => c.provider === 'antigravity' && c.profilePath.trim() === '')) {
              changed = true;
              continue;
            }
            cleanedAccounts.push(acc);
          } else if (!keptLegacyDefault) {
            keptLegacyDefault = true;
            changed = true;
            cleanedAccounts.push({
              ...acc,
              name: 'Antigravity — Padrão',
              profilePath: '',
            });
          } else {
            changed = true;
          }
        } else {
          cleanedAccounts.push(acc);
        }
      }

      if (changed) {
        store.setAccounts(cleanedAccounts);
      }
    }

    // Auto-descobre perfis locais na primeira execução se nenhuma conta estiver cadastrada
    if (store.getAccounts().length === 0) {
      const discovered = await discoverLocalProfiles([]);
      if (discovered.length > 0) {
        const initialAccounts: AccountProfile[] = discovered.map((d) => ({
          id: crypto.randomUUID(),
          provider: d.provider,
          name: d.suggestedName,
          profilePath: d.profilePath,
          enabled: true,
          createdAt: Date.now(),
        }));
        store.setAccounts(initialAccounts);
      }
    }

    manager = new ProviderManager(
      store,
      (state) => pushStateToRenderer(state),
      (title, body) => {
        if (Notification.isSupported()) {
          new Notification({ title, body }).show();
        }
      },
    );

    createWindow();
    tray = new Tray(createTrayIcon('ok'));
    tray.setToolTip('AI Usage Tracker');
    tray.on('click', () => togglePopover());
    tray.on('double-click', () => showPopover());
    rebuildTrayMenu();

    registerIpcHandlers();
    manager.start();

    if (!startHidden) {
      if (popoverWindow && !popoverWindow.isDestroyed()) {
        popoverWindow.once('ready-to-show', () => showPopover());
        // Fallback caso o evento ready-to-show já tenha disparado
        setTimeout(() => {
          if (popoverWindow && !popoverWindow.isDestroyed() && !popoverWindow.isVisible()) {
            showPopover();
          }
        }, 1200);
      }
    }

    applyStartupSetting(store.getSettings().launchAtStartup);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    manager?.stop();
  });

  app.on('window-all-closed', () => {
    // Mantém rodando no System Tray
  });
}
