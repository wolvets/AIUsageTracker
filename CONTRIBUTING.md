# Guia de Contribuição e Fluxo Git

Este repositório adota boas práticas de **branching**, **`git worktree`**, **Conventional Commits** e **Semantic Versioning (SemVer)** para manter histórico limpo e releases reproduzíveis.

---

## 1. Estratégia de Branches

- **`main`**: sempre estável e pronta para release. Não faça commits diretos de funcionalidades em andamento.
- **`feat/<descricao>`**: novas funcionalidades (ex.: `feat/tray-notifications`).
- **`fix/<descricao>`**: correções de bugs (ex.: `fix/rounded-corners-win11`).
- **`docs/<descricao>`**: alterações apenas de documentação.
- **`chore/<descricao>`**: manutenção, dependências e CI.
- **`release/vX.Y.Z`**: branch curta de preparação de release (bump de versão + `CHANGELOG.md`).

Fluxo básico:

```powershell
git checkout main
git pull origin main
git checkout -b fix/exemplo
# ... alterações, testes e commits ...
git push -u origin fix/exemplo
# Abrir Pull Request -> validar CI -> Merge em main
```

---

## 2. Trabalhando em paralelo com `git worktree`

Para desenvolver uma feature ou correção sem sujar a pasta principal (ideal para quem usa agentes/orquestradores como **T3 Code** em paralelo):

```powershell
# Criar worktree isolado em uma nova branch
git worktree add ..\AIUsageTracker-feat -b feat/nova-feature

# Listar worktrees ativos
git worktree list

# Remover worktree após o merge
git worktree remove ..\AIUsageTracker-feat
git branch -d feat/nova-feature
```

Cada worktree possui seu próprio diretório de trabalho e branch, compartilhando o mesmo `.git` (sem duplicar o repositório).

---

## 3. Conventional Commits

Use prefixos padronizados nas mensagens de commit:

- `feat:` nova funcionalidade (incrementa `MINOR`)
- `fix:` correção de bug (incrementa `PATCH`)
- `docs:` documentação
- `refactor:` refatoração sem mudança de comportamento
- `test:` adição ou ajuste de testes
- `chore:` manutenção, build, CI ou bump de versão
- `BREAKING CHANGE:` ou `!` no tipo (incrementa `MAJOR`)

Exemplos:
- `fix(ui): restore rounded corners on Windows 11`
- `feat(codex): add live rate limits via app-server`
- `chore(release): prepare v0.1.1`

---

## 4. Semantic Versioning e Checklist de Release

Seguimos `MAJOR.MINOR.PATCH`:

- **PATCH (`0.1.0` → `0.1.1`):** correções de bugs, ajustes visuais ou melhorias internas compatíveis.
- **MINOR (`0.1.1` → `0.2.0`):** novos recursos compatíveis.
- **MAJOR (`0.x.y` → `1.0.0`):** mudanças incompatíveis ou marco de estabilidade.

> **Regra de ouro:** nunca sobrescreva binários de uma release já publicada. Cada nova alteração distribuída gera uma nova versão, uma nova **tag anotada** e uma nova **GitHub Release**.

### Passos para publicar uma nova versão

1. Criar branch `release/vX.Y.Z`:
   ```powershell
   git checkout -b release/v0.1.1
   ```
2. Atualizar a versão em `package.json`, `package-lock.json` e `electron/providers/codexAdapter.ts` (`clientInfo.version`).
3. Registrar as mudanças em `CHANGELOG.md`.
4. Validar tudo:
   ```powershell
   npm run typecheck
   npm test
   npm run build:win
   ```
5. Fazer commit na branch de release, merge em `main` (`--no-ff`), criar tag anotada e publicar:
   ```powershell
   git commit -am "chore(release): prepare v0.1.1"
   git checkout main
   git merge --no-ff release/v0.1.1 -m "Merge branch 'release/v0.1.1' into main"
   git tag -a v0.1.1 -m "Release v0.1.1"
   git push origin main --follow-tags
   gh release create v0.1.1 "release/AI Usage Tracker 0.1.1.exe" "release/AI Usage Tracker Setup 0.1.1.exe" --title "AI Usage Tracker v0.1.1" --notes-file ...
   ```
