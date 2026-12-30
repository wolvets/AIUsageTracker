import React from 'react';
import { ArrowLeft, Power, ShieldCheck } from 'lucide-react';
import type { AppSettings } from '../../electron/providers/types';
import { THEME_PALETTES } from '../utils/theme';

interface SettingsViewProps {
  settings: AppSettings;
  onClose: () => void;
  onUpdate: (partial: Partial<AppSettings>) => Promise<void>;
  onQuit: () => void;
}

const THRESHOLDS: Array<{ label: string; value: number | null }> = [
  { label: 'Off', value: null },
  { label: '75%', value: 75 },
  { label: '80%', value: 80 },
  { label: '90%', value: 90 },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onClose,
  onUpdate,
  onQuit,
}) => {
  const activeTheme = settings.themeColor ?? 'obsidian';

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
        <h2 className="text-[13px] font-medium tracking-[-0.01em] text-white/95">Configurações</h2>
      </div>

      <div className="custom-scroll flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {/* Fundo transparente */}
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <div>
            <p className="text-[12px] font-medium text-white/90">Fundo transparente</p>
            <p className="text-[10.5px] text-white/45">
              Moldura externa translúcida (cartões sempre opacos)
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.transparentMode !== false}
            onChange={(e) => void onUpdate({ transparentMode: e.target.checked })}
            className="h-4 w-4 accent-emerald-400"
          />
        </label>

        {/* Cor do tema */}
        <div className="rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <p className="text-[12px] font-medium text-white/90">Cor do tema</p>
          <p className="mb-2.5 text-[10.5px] text-white/45">Personaliza a janela e os cartões</p>
          <div className="grid grid-cols-5 gap-1.5">
            {THEME_PALETTES.map((palette) => {
              const selected = activeTheme === palette.id;
              return (
                <button
                  key={palette.id}
                  type="button"
                  title={palette.label}
                  onClick={() => void onUpdate({ themeColor: palette.id })}
                  className={`flex flex-col items-center gap-1 rounded-lg border py-2 transition ${
                    selected
                      ? 'border-white/40 bg-[var(--ia-tab-active)] text-white'
                      : 'border-white/[0.06] bg-[var(--ia-input-bg)] text-white/50 hover:border-white/20 hover:text-white/85'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full ${selected ? 'ring-2 ring-white/80 ring-offset-1 ring-offset-transparent' : ''}`}
                    style={{ backgroundColor: palette.swatch }}
                  />
                  <span className="truncate text-[9.5px] font-medium">{palette.label.split(' ')[0]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <div>
            <p className="text-[12px] font-medium text-white/90">Iniciar com o Windows</p>
            <p className="text-[10.5px] text-white/45">Abrir minimizado na bandeja</p>
          </div>
          <input
            type="checkbox"
            checked={settings.launchAtStartup}
            onChange={(e) => void onUpdate({ launchAtStartup: e.target.checked })}
            className="h-4 w-4 accent-emerald-400"
          />
        </label>

        <div className="rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <p className="text-[12px] font-medium text-white/90">Alerta de consumo</p>
          <p className="mb-2.5 text-[10.5px] text-white/45">
            Notificação local uma vez por janela
          </p>
          <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-[var(--ia-input-bg)] p-0.5">
            {THRESHOLDS.map((t) => (
              <button
                key={String(t.value)}
                type="button"
                onClick={() => void onUpdate({ alertThresholdPercent: t.value })}
                className={`rounded-md py-1 text-[10.5px] font-medium transition ${
                  settings.alertThresholdPercent === t.value
                    ? 'bg-[var(--ia-tab-active)] text-white'
                    : 'text-white/50 hover:text-white/85'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[var(--ia-card-bg)] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-emerald-400/90">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="text-[11.5px] font-medium">Privacidade e Termos</span>
          </div>
          <ul className="space-y-1 text-[10.5px] leading-relaxed text-white/55">
            <li>• Não lê credenciais, cookies nem tokens OAuth.</li>
            <li>• Não chama endpoints internos não documentados.</li>
            <li>• Codex usa logs locais; Claude e Antigravity usam CLIs oficiais sob demanda (cooldown 60s).</li>
          </ul>
        </div>

        <button
          type="button"
          onClick={onQuit}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-400/25 bg-[#1f1318] py-2 text-[11.5px] font-medium text-rose-300 transition hover:bg-[#2a1820]"
        >
          <Power className="h-3.5 w-3.5" />
          Encerrar AI Usage Tracker
        </button>
      </div>
    </div>
  );
};
