import { contextBridge, ipcRenderer } from 'electron';
import type { AccountProfile, AppSettings, AppStatePayload, IAUsageApi } from './providers/types';

const api: IAUsageApi = {
  getState: () => ipcRenderer.invoke('iausage:get-state'),
  refreshAll: () => ipcRenderer.invoke('iausage:refresh-all'),
  refreshAccount: (accountId: string) => ipcRenderer.invoke('iausage:refresh-account', accountId),
  addAccount: (input: Omit<AccountProfile, 'id' | 'createdAt'>) =>
    ipcRenderer.invoke('iausage:add-account', input),
  updateAccount: (account: AccountProfile) => ipcRenderer.invoke('iausage:update-account', account),
  deleteAccount: (accountId: string) => ipcRenderer.invoke('iausage:delete-account', accountId),
  discoverProfiles: () => ipcRenderer.invoke('iausage:discover-profiles'),
  pickFolder: (defaultPath?: string) => ipcRenderer.invoke('iausage:pick-folder', defaultPath),
  installClaudeHook: (accountId: string) => ipcRenderer.invoke('iausage:install-claude-hook', accountId),
  updateSettings: (partial: Partial<AppSettings>) => ipcRenderer.invoke('iausage:update-settings', partial),
  onStateUpdated: (callback: (state: AppStatePayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AppStatePayload) => callback(state);
    ipcRenderer.on('iausage:state-updated', handler);
    return () => ipcRenderer.removeListener('iausage:state-updated', handler);
  },
  openExternal: (url: string) => ipcRenderer.invoke('iausage:open-external', url),
  setContentHeight: (height: number) => ipcRenderer.invoke('iausage:set-content-height', height),
  hideWindow: () => ipcRenderer.invoke('iausage:hide-window'),
  quitApp: () => ipcRenderer.invoke('iausage:quit-app'),
};

contextBridge.exposeInMainWorld('iaUsage', api);
