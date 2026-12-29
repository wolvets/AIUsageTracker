import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FolderOpen,
  Pencil,
  PlugZap,
  Plus,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AccountProfile,
  DiscoveredProfile,
  ProviderType,
  QuotaSnapshot,
} from '../../electron/providers/types';
import { ProviderLogo } from './ProviderLogos';

interface AccountsModalProps {
  accounts: AccountProfile[];
  snapshots: Record<string, QuotaSnapshot>;
  initialEditAccount?: AccountProfile | null;
  onClose: () => void;
  onAdd: (input: Omit<AccountProfile, 'id' | 'createdAt'>) => Promise<void>;
  onUpdate: (account: AccountProfile) => Promise<void>;
  onDelete: (accountId: string) => Promise<void>;
  onDiscover: () => Promise<DiscoveredProfile[]>;
  onPickFolder: (defaultPath?: string) => Promise<string | null>;
  onInstallClaudeHook: (accountId: string) => Promise<{ ok: boolean; message: string }>;
}

const PROVIDER_LABELS: Record<ProviderType, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  antigravity: 'Antigravity',
};

const PATH_HINT: Record<ProviderType, string> = {
  codex: 'CODEX_HOME (ex: C:\\Users\\voce\\.codex)',
  claude: 'CLAUDE_CONFIG_DIR (ex: C:\\Users\\voce\\.claude)',
  antigravity: 'ANTIGRAVITY_DATA_DIR (opcional)',
};

export const AccountsModal: React.FC<AccountsModalProps> = ({
  accounts,
  snapshots,
  initialEditAccount = null,
  onClose,
  onAdd,
  onUpdate,
  onDelete,
  onDiscover,
  onPickFolder,
  onInstallClaudeHook,
}) => {
  const [editing, setEditing] = useState<AccountProfile | null>(initialEditAccount);
  const [provider, setProvider] = useState<ProviderType>(initialEditAccount?.provider ?? 'codex');
  const [name, setName] = useState(initialEditAccount?.name ?? '');
  const [profilePath, setProfilePath] = useState(initialEditAccount?.profilePath ?? '');
  const [discovered, setDiscovered] = useState<DiscoveredProfile[] | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEditing(initialEditAccount);
    if (initialEditAccount) {
      setProvider(initialEditAccount.provider);
      setName(initialEditAccount.name);
      setProfilePath(initialEditAccount.profilePath);
      setFeedback(null);
    }
  }, [initialEditAccount]);

  const startEdit = (acc: AccountProfile) => {
    setEditing(acc);
    setProvider(acc.provider);
    setName(acc.name);
    setProfilePath(acc.profilePath);
    setFeedback(null);
  };

  const cancelEdit = () => {
    setEditing(null);
    setName('');
    setProfilePath('');
  };

  const handleBrowse = async () => {
    const picked = await onPickFolder(profilePath || undefined);
    if (picked) setProfilePath(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFeedback({ ok: false, text: 'Informe um nome para a conta.' });
      return;
    }
    if (provider !== 'antigravity' && !profilePath.trim()) {
      setFeedback({ ok: false, text: 'Selecione a pasta de perfil local.' });
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await onUpdate({
          ...editing,
          provider,
          name: trimmedName,
          profilePath: profilePath.trim(),
        });
        setEditing(null);
        setName('');
        setProfilePath('');
        setFeedback({ ok: true, text: 'Conta atualizada.' });
      } else {
        await onAdd({
          provider,
          name: trimmedName,
          profilePath: profilePath.trim(),
          enabled: true,
        });
        setName('');
        setProfilePath('');
        setFeedback({ ok: true, text: 'Conta adicionada.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDiscover = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const list = await onDiscover();
      setDiscovered(list);
      if (list.length === 0) {
        setFeedback({ ok: false, text: 'Nenhum perfil local encontrado.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddDiscovered = async (item: DiscoveredProfile) => {
    setBusy(true);
    try {
      await onAdd({
        provider: item.provider,
        name: item.suggestedName,
        profilePath: item.profilePath,
        enabled: true,
      });
      setDiscovered((prev) =>
        prev
          ? prev.map((p) =>
              p.provider === item.provider && p.profilePath === item.profilePath
                ? { ...p, alreadyAdded: true }
                : p,
            )
          : null,
      );
      setFeedback({ ok: true, text: `${item.suggestedName} adicionada.` });
    } finally {
      setBusy(false);
    }
  };

  const handleHook = async (accountId: string) => {
    setBusy(true);
    try {
      const res = await onInstallClaudeHook(accountId);
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-3.5 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-white/60 transition hover:bg-white/[0.08] hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h2 className="text-[13px] font-medium tracking-[-0.01em] text-white/95">Contas</h2>
      </div>

      <div className="custom-scroll flex-1 space-y-3 overflow-y-auto p-3.5">
        {feedback && (
          <div
            className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
              feedback.ok
                ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200'
                : 'border-rose-400/25 bg-rose-400/10 text-rose-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Auto-detecção */}
        <div className="rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[12px] font-medium text-white/90">Perfis locais</p>
              <p className="text-[10.5px] text-white/45">Detecta pastas do T3 Code e CLIs</p>
            </div>
            <button
              type="button"
              onClick={handleDiscover}
              disabled={busy}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white/[0.10] px-2.5 py-1.5 text-[11px] font-medium text-white/90 transition hover:bg-white/[0.16] disabled:opacity-50"
            >
              <Search className="h-3 w-3" />
              Detectar
            </button>
          </div>

          {discovered && discovered.length > 0 && (
            <div className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2.5">
              {discovered.map((item) => (
                <div
                  key={`${item.provider}:${item.profilePath}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--ia-input-bg)] px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ProviderLogo provider={item.provider} className="h-3.5 w-3.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-white/90">
                        {item.suggestedName}
                      </p>
                      <p className="truncate text-[10px] text-white/40">{item.details}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={item.alreadyAdded || busy}
                    onClick={() => handleAddDiscovered(item)}
                    className="shrink-0 rounded-md bg-white/[0.10] px-2 py-1 text-[10px] font-medium text-white/85 hover:bg-white/[0.18] disabled:opacity-35"
                  >
                    {item.alreadyAdded ? 'Adicionada' : 'Adicionar'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Adicionar ou editar conta */}
        <form
          onSubmit={handleSubmit}
          className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3"
        >
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-medium text-white/90">
              {editing ? 'Editar conta' : 'Nova conta'}
            </p>
            {editing && (
              <button
                type="button"
                onClick={cancelEdit}
                className="text-[10.5px] text-white/45 hover:text-white/80"
              >
                Cancelar
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[var(--ia-input-bg)] p-0.5">
            {(['codex', 'claude', 'antigravity'] as ProviderType[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProvider(p)}
                className={`rounded-md py-1 text-[10.5px] font-medium transition ${
                  provider === p ? 'bg-[var(--ia-tab-active)] text-white' : 'text-white/50 hover:text-white/85'
                }`}
              >
                {PROVIDER_LABELS[p]}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Ex: ${PROVIDER_LABELS[provider]} — Trabalho`}
            className="w-full rounded-lg border border-white/[0.09] bg-[var(--ia-input-bg)] px-2.5 py-1.5 text-[11.5px] text-white placeholder-white/30 outline-none focus:border-white/25"
          />

          <div className="flex gap-1.5">
            <input
              type="text"
              value={profilePath}
              onChange={(e) => setProfilePath(e.target.value)}
              placeholder={PATH_HINT[provider]}
              className="min-w-0 flex-1 rounded-lg border border-white/[0.09] bg-[var(--ia-input-bg)] px-2.5 py-1.5 text-[11px] text-white placeholder-white/30 outline-none focus:border-white/25"
            />
            <button
              type="button"
              onClick={handleBrowse}
              title="Escolher pasta"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[var(--ia-input-bg)] text-white/65 hover:bg-white/[0.08] hover:text-white"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/[0.14] py-1.5 text-[11.5px] font-medium text-white transition hover:bg-white/[0.20] disabled:opacity-45"
          >
            {editing ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {editing ? 'Salvar alterações' : 'Salvar conta'}
          </button>
        </form>

        {/* Contas cadastradas */}
        <div className="space-y-1.5">
          <p className="px-0.5 text-[10.5px] font-medium text-white/45">
            Cadastradas ({accounts.length})
          </p>
          {accounts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-white/[0.10] bg-[var(--ia-card-bg)] p-3 text-center text-[11px] text-white/40">
              Nenhuma conta adicionada.
            </p>
          ) : (
            accounts.map((acc) => {
              const hookInstalled = snapshots[acc.id]?.hookInstalled;
              return (
                <div
                  key={acc.id}
                  className="rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <ProviderLogo provider={acc.provider} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-medium text-white/90">{acc.name}</p>
                        <p className="truncate text-[10px] text-white/40">
                          {acc.profilePath || 'Perfil padrão do CLI'}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => startEdit(acc)}
                        title="Editar"
                        className="flex h-6 w-6 items-center justify-center rounded-md text-white/45 hover:bg-white/[0.08] hover:text-white"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(acc.id)}
                        title="Remover"
                        className="flex h-6 w-6 items-center justify-center rounded-md text-white/45 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {acc.provider === 'claude' && (
                    <div className="mt-2 flex items-center justify-between border-t border-white/[0.06] pt-2">
                      <span className="text-[10px] text-white/40">
                        {hookInstalled ? 'Hook statusLine ativo' : 'Hook statusLine (opcional)'}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleHook(acc.id)}
                        className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-white/80 hover:bg-white/[0.14]"
                      >
                        <PlugZap className="h-3 w-3" />
                        {hookInstalled ? 'Reinstalar' : 'Instalar'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
