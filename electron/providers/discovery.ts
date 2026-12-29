import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { AccountProfile, DiscoveredProfile } from './types';

function formatSuffixName(base: string, folderName: string, prefix: string): string {
  const suffix = folderName.slice(prefix.length).replace(/^[_-]+/, '');
  if (!suffix) return `${base} — Padrão`;
  const formatted = suffix
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return `${base} — ${formatted}`;
}

function normalizePath(p: string): string {
  return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
}

function checkCommandExists(cmd: string): Promise<boolean> {
  const checker = process.platform === 'win32' ? 'where.exe' : 'which';
  return new Promise((resolve) => {
    execFile(checker, [cmd], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      resolve(!err && Boolean(stdout.trim()));
    });
  });
}

/**
 * Descobre pastas de perfil compatíveis com T3 Code e CLIs oficiais
 * sem ler nenhum arquivo de autenticação/credenciais.
 */
export async function discoverLocalProfiles(
  existingAccounts: AccountProfile[],
  homeDir: string = os.homedir(),
): Promise<DiscoveredProfile[]> {
  const discovered: DiscoveredProfile[] = [];
  const existingPaths = new Set(existingAccounts.map((a) => `${a.provider}:${normalizePath(a.profilePath || '')}`));

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(homeDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const fullPath = path.join(homeDir, name);

    if (name === '.codex' || name.startsWith('.codex_') || name.startsWith('.codex-')) {
      const hasSessions = fs.existsSync(path.join(fullPath, 'sessions'));
      discovered.push({
        provider: 'codex',
        suggestedName: formatSuffixName('Codex', name, '.codex'),
        profilePath: fullPath,
        details: hasSessions ? 'Logs de sessão encontrados' : 'Pasta CODEX_HOME detectada',
        alreadyAdded: existingPaths.has(`codex:${normalizePath(fullPath)}`),
      });
    } else if (name === '.claude' || name.startsWith('.claude_') || name.startsWith('.claude-')) {
      const hasProjects = fs.existsSync(path.join(fullPath, 'projects'));
      discovered.push({
        provider: 'claude',
        suggestedName: formatSuffixName('Claude Code', name, '.claude'),
        profilePath: fullPath,
        details: hasProjects ? 'Logs locais (projects/) encontrados' : 'Pasta CLAUDE_CONFIG_DIR detectada',
        alreadyAdded: existingPaths.has(`claude:${normalizePath(fullPath)}`),
      });
    } else if (
      name !== '.antigravity-ide' &&
      name !== '.antigravity' &&
      (name.startsWith('.antigravity_') || name.startsWith('.antigravity-'))
    ) {
      discovered.push({
        provider: 'antigravity',
        suggestedName: formatSuffixName('Antigravity', name, '.antigravity'),
        profilePath: fullPath,
        details: 'Pasta ANTIGRAVITY_DATA_DIR detectada',
        alreadyAdded: existingPaths.has(`antigravity:${normalizePath(fullPath)}`),
      });
    }
  }

  const agyAvailable = await checkCommandExists('agy');
  const hasDefaultAgy = existingAccounts.some((a) => a.provider === 'antigravity' && !a.profilePath.trim());
  if (agyAvailable) {
    discovered.push({
      provider: 'antigravity',
      suggestedName: 'Antigravity — Padrão',
      profilePath: '',
      details: 'CLI oficial `agy` detectado no PATH',
      alreadyAdded: hasDefaultAgy,
    });
  }

  return discovered.sort((a, b) => a.provider.localeCompare(b.provider) || a.suggestedName.localeCompare(b.suggestedName));
}
