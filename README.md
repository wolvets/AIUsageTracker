# AI Usage Tracker

Aplicativo para **Windows System Tray** (bandeja do sistema, próximo ao relógio) que acompanha em tempo real as cotas de múltiplas contas de assinatura de **ChatGPT Codex CLI**, **Claude Code** e **Google Antigravity** — ideal para quem usa o **T3 Code** como orquestrador ou trabalha diretamente nos CLIs.

> **100% local-first e em conformidade com os Termos de Serviço (ToS)** da OpenAI, Anthropic e Google. Nenhuma senha, cookie, chave de API ou token OAuth é lido ou armazenado.

![Preview do AI Usage Tracker](docs/ui-ux-mockup.jpg)

---

## Download

Baixe sempre a versão mais recente na página de [Releases](https://github.com/wolvets/AIUsageTracker/releases/latest):

- **Versão portátil (sem instalação):** `AI Usage Tracker <versão>.exe`
- **Instalador Windows (NSIS):** `AI Usage Tracker Setup <versão>.exe`

Veja o histórico completo de alterações em [CHANGELOG.md](CHANGELOG.md).

> **Aviso do Windows SmartScreen:** por ser um executável indie sem certificado comercial de assinatura de código, o Windows pode exibir *"O Windows protegeu seu computador"*. Clique em **Mais informações → Executar assim mesmo**.

---

## Recursos

- **Múltiplas contas por provedor:** cadastre, edite e remova perfis pessoais e de trabalho com suporte nativo às pastas isoladas do **T3 Code** (`CODEX_HOME`, `CLAUDE_CONFIG_DIR` e `ANTIGRAVITY_DATA_DIR`).
- **Auto-detecção inicial:** identifica automaticamente perfis `.codex*`, `.claude*` e o CLI `agy` na primeira abertura.
- **Visual nativo Windows 11:**
  - Logos oficiais de **OpenAI**, **Claude** e **Google Antigravity**.
  - **Cartões 100% opacos** para máxima legibilidade, com opção de **Fundo transparente** na moldura externa.
  - **5 temas de cor:** `Obsidiana`, `Azul Noite`, `Violeta`, `Esmeralda` e `Âmbar`.
  - **Altura dinâmica:** a janela cresce ou encolhe automaticamente ancorada acima do relógio para caber todas as contas visíveis.
- **Atualização rápida e paralela:** todos os provedores atualizam em paralelo e cada card exibe os novos dados assim que fica pronto.
- **Countdown em tempo real:** mostra o tempo restante para reset de cada janela (`5h` e `7d`/`Semanal`).
- **Alertas locais do Windows:** notificação opcional (Off, `75%`, `80%`, `90%`), disparada uma única vez por janela de reset.
- **Iniciar com o Windows:** opção de abrir minimizado na bandeja do sistema (`--hidden`).

---

## Como cada IA é consultada (Conformidade ToS)

| Provedor | Mecanismo oficial | Como atualiza | Requisitos |
| :--- | :--- | :--- | :--- |
| **ChatGPT Codex CLI** | Consulta oficial ao vivo via `codex app-server` (`account/rateLimits/read`) + fallback passivo em `<CODEX_HOME>/sessions/**/rollout-*.jsonl` | Sob demanda (botão `↻`, cooldown 60s) e file watcher | CLI oficial `codex` autenticado no `PATH` (ou sessões locais) |
| **Claude Code** | Evento oficial `rate_limit_event` (`unifiedWindows.five_hour` e `seven_day`) via CLI oficial `claude` + streaming local de logs JSONL + hook opcional `statusLine` | Sob demanda (botão `↻`, cooldown 60s) e cache local | CLI oficial `claude` instalado e autenticado no `PATH` |
| **Google Antigravity** | Comando oficial `agy usage --json` (`command.data.groups[].buckets[]`) | Sob demanda (botão `↻`, cooldown 60s) | CLI oficial `agy` instalado e autenticado no `PATH` |

### Garantias de privacidade e termos
- **Não lê** `auth.json`, `.credentials.json`, cookies de navegador nem tokens OAuth.
- **Não chama** endpoints internos ou não documentados.
- **Sem polling agressivo em segundo plano:** consultas aos CLIs oficiais (`agy` e `claude`) acontecem apenas quando você clica em atualizar, respeitando cooldown mínimo de **60 segundos** por conta.
- Todas as configurações e caches ficam apenas localmente em `%APPDATA%\ai-usage-tracker\`.

---

## Usando múltiplas contas (T3 Code / CLIs)

1. Abra o **AI Usage Tracker** pelo ícone na bandeja do sistema (próximo ao relógio — pode estar dentro da seta `^` no Windows 11).
2. Clique no botão **`+`** no topo para abrir **Contas**.
3. Clique em **Detectar** para importar automaticamente seus perfis locais, ou adicione manualmente informando um apelido e a pasta do perfil:
   - **Codex:** pasta `CODEX_HOME` (ex.: `C:\Users\voce\.codex`, `C:\Users\voce\.codex_trabalho`).
   - **Claude Code:** pasta `CLAUDE_CONFIG_DIR` (ex.: `C:\Users\voce\.claude`, `C:\Users\voce\.claude_pessoal`).
   - **Antigravity:** vazio para o perfil padrão do CLI `agy`, ou uma pasta `ANTIGRAVITY_DATA_DIR` customizada.
4. Para trocar a pasta ou renomear qualquer conta depois, clique no ícone de **lápis** no próprio card.

> **Hook `statusLine` (opcional para Claude Code):** em **Contas**, há um botão opcional para instalar o hook oficial `statusLine` no `settings.json` do Claude Code (com backup automático e preservação de qualquer `statusLine` anterior).

---

## Solução de problemas

- **Codex mostra `0% resetado`:** significa que a última sessão gravada nos logs locais já passou do horário de reset. Ao usar o Codex novamente, os novos percentuais aparecem sozinhos.
- **Claude ou Antigravity mostra erro de CLI não encontrado:** confirme no PowerShell se `claude --version` ou `agy usage --json` funcionam no `PATH`.
- **Log de erros:** caso ocorra alguma exceção inesperada, verifique `%APPDATA%\ai-usage-tracker\error.log`.
- **Botão de atualizar desabilitado:** os CLIs oficiais têm cooldown de **60 segundos** por conta para evitar requisições excessivas.

---

## Desenvolvimento local

### Pré-requisitos
- Node.js 20+
- Windows 10/11 (para testar System Tray, Acrylic e gerar executáveis `.exe`)

### Comandos

```powershell
# Instalar dependências
npm install

# Executar em modo desenvolvimento (Vite + Electron System Tray)
npm run dev

# Executar testes unitários dos parsers (Vitest)
npm test

# Validar TypeScript (renderer + main)
npm run typecheck

# Gerar build de produção (dist/ e dist-electron/)
npm run build

# Gerar executáveis Windows (portátil e instalador NSIS em release/)
npm run build:win
```

### Estrutura do projeto

```text
├── electron/
│   ├── main.ts                  # Processo principal, System Tray, Acrylic e IPC
│   ├── preload.ts               # Ponte contextBridge segura (window.iaUsage)
│   ├── store.ts                 # Persistência local de perfis, temas e snapshots
│   └── providers/
│       ├── types.ts             # Modelo unificado de contas, janelas e configurações
│       ├── codexAdapter.ts      # Parser somente-leitura de rollout-*.jsonl
│       ├── claudeAdapter.ts     # rate_limit_event (CLI/JSONL) + hook statusLine
│       ├── antigravityAdapter.ts# Executor sob demanda de `agy usage --json`
│       ├── discovery.ts         # Auto-detecção de perfis locais
│       └── providerManager.ts   # Orquestração paralela, watchers e alertas
├── src/
│   ├── components/
│   │   ├── ProviderLogos.tsx    # Logos oficiais (OpenAI, Claude, Antigravity)
│   │   ├── QuotaCard.tsx        # Card opaco com barras e countdown
│   │   ├── AccountsModal.tsx    # CRUD de contas e detecção de perfis
│   │   └── SettingsView.tsx     # Transparência, 5 temas, startup e alertas
│   ├── utils/
│   │   ├── format.ts            # Formatação de tempo, tokens e barras
│   │   └── theme.ts             # Paletas de cor e variáveis CSS
│   └── App.tsx                  # Popover com altura dinâmica
└── tests/
    └── adapters.test.ts         # Testes unitários dos parsers e regras
```

---

## Contribuição e Versionamento

Consulte [CONTRIBUTING.md](CONTRIBUTING.md) para o fluxo recomendado com **branches**, **`git worktree`**, **Conventional Commits** e **Semantic Versioning (SemVer)**.

---

## Licença

Distribuído sob a licença [MIT](LICENSE).
