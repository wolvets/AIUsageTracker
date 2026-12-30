# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e este projeto adota [Semantic Versioning (SemVer)](https://semver.org/lang/pt-BR/).

## [0.1.2] - 2026-12-29

### Corrigido
- **Codex voltando para `0% resetado` ao reabrir o app ou clicar no tray:** leituras passivas antigas de `rollout-*.jsonl` (ou vazias) não sobrescrevem mais o snapshot ao vivo mais recente obtido via `codex app-server` (`shouldApplyPassiveSnapshot`).
- Adicionados testes unitários cobrindo preservação de snapshot ao vivo vs. atualização por log local mais recente.

## [0.1.1] - 2026-12-29

### Corrigido
- Restaurados os **cantos arredondados** (`rounded-2xl`) e a **transparência limpa** da moldura externa no Windows 11 (removido `backgroundMaterial: 'acrylic'` que gerava caixa cinza opaca e cantos retos no Electron 33).
- Adicionado ticker de 1s (ativo apenas durante cooldown) para o botão de atualizar (`↻`) reabilitar imediatamente ao término da contagem.

### Adicionado
- [CONTRIBUTING.md](CONTRIBUTING.md) documentando fluxo de branches, `git worktree`, Conventional Commits e checklist de release SemVer.
- [CHANGELOG.md](CHANGELOG.md) seguindo Keep a Changelog.
- Workflow de CI em [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (`typecheck`, `test` e `build`).

### Alterado
- Atualização de versão em `package.json`, `package-lock.json` e `clientInfo` do Codex app-server para `0.1.1`.
- Links de download do `README.md` apontando para `releases/latest` com nomes versionados.

## [0.1.0] - 2026-12-29

### Adicionado
- Aplicativo **AI Usage Tracker** para **Windows System Tray**.
- Monitoramento oficial e local-first de **ChatGPT Codex CLI** (`codex app-server` + fallback `rollout-*.jsonl`), **Claude Code** (`rate_limit_event` + logs locais + hook opcional `statusLine`) e **Google Antigravity** (`agy usage --json`).
- Suporte a múltiplas contas e perfis isolados do **T3 Code** (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `ANTIGRAVITY_DATA_DIR`), com auto-detecção e edição por card.
- Logos oficiais das marcas, cartões 100% opacos, toggle de fundo transparente, 5 temas de cor e altura dinâmica ancorada acima do relógio.
- Atualização paralela/progressiva, alertas locais opcionais e inicialização com o Windows.
- Executáveis Windows (`portable` e `nsis`) e testes unitários com Vitest (13 testes).
