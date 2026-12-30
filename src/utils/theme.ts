import type React from 'react';
import type { ThemeColor } from '../../electron/providers/types';

export interface ThemePalette {
  id: ThemeColor;
  label: string;
  swatch: string;
  shellRgb: string;
  cardBg: string;
  cardHover: string;
  inputBg: string;
  tabActive: string;
}

export const THEME_PALETTES: ThemePalette[] = [
  {
    id: 'obsidian',
    label: 'Obsidiana',
    swatch: '#475569',
    shellRgb: '10, 12, 16',
    cardBg: '#161922',
    cardHover: '#1b1f2b',
    inputBg: '#0f1118',
    tabActive: '#232836',
  },
  {
    id: 'midnight',
    label: 'Azul Noite',
    swatch: '#3b82f6',
    shellRgb: '9, 14, 26',
    cardBg: '#121b2e',
    cardHover: '#17223a',
    inputBg: '#0b1120',
    tabActive: '#1f2f50',
  },
  {
    id: 'violet',
    label: 'Violeta',
    swatch: '#8b5cf6',
    shellRgb: '15, 11, 26',
    cardBg: '#1a142b',
    cardHover: '#221a38',
    inputBg: '#110c1f',
    tabActive: '#2f234d',
  },
  {
    id: 'emerald',
    label: 'Esmeralda',
    swatch: '#10b981',
    shellRgb: '8, 18, 16',
    cardBg: '#11211d',
    cardHover: '#162b26',
    inputBg: '#0a1512',
    tabActive: '#1e3a33',
  },
  {
    id: 'amber',
    label: 'Âmbar',
    swatch: '#f59e0b',
    shellRgb: '19, 15, 10',
    cardBg: '#1f1912',
    cardHover: '#292118',
    inputBg: '#14100b',
    tabActive: '#382c1d',
  },
];

export function getThemePalette(id?: ThemeColor): ThemePalette {
  return THEME_PALETTES.find((t) => t.id === id) ?? THEME_PALETTES[0]!;
}

export function getThemeStyle(
  themeColor: ThemeColor | undefined,
  transparentMode: boolean | undefined,
): React.CSSProperties {
  const palette = getThemePalette(themeColor);
  const alpha = transparentMode === false ? 1 : 0.74;
  return {
    ['--ia-shell-bg' as string]: `rgba(${palette.shellRgb}, ${alpha})`,
    ['--ia-card-bg' as string]: palette.cardBg,
    ['--ia-card-hover' as string]: palette.cardHover,
    ['--ia-input-bg' as string]: palette.inputBg,
    ['--ia-tab-active' as string]: palette.tabActive,
  };
}
