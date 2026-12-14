# YeStrading

Corretora **local** de paper trading para treinar day trade com **dinheiro fictício**, com um coach de IA que ensina critérios, processo e gestão de risco. Produto da y.e.s.

> Quase todo mundo perde dinheiro com day trade. O YeStrading existe para treinar processo, risco e disciplina sem arriscar dinheiro e para mostrar, com estatística, se existe vantagem. Ele nunca promete lucro e não é recomendação de investimento.

Estado atual: fases 0–5 entregues e **modo SaaS** (Postgres, Docker, LGPD/RGPD, plano Pro com Stripe).

**Demonstração no navegador:** https://yestrading.vercel.app (os dados ficam só no seu navegador).

## Requisitos (Windows, macOS ou Linux)

- Node.js 22.12+ (testado com Node 24 no CI e Node 26 localmente)
- pnpm 10 (`npm i -g pnpm` ou `corepack enable`)
- Nenhuma build tool nativa é necessária.

## Rodar

```sh
pnpm i
pnpm dev
```

- Web: http://127.0.0.1:5173
- Servidor (API + WebSocket): http://127.0.0.1:4310. A web faz proxy de `/api` e `/ws`.
- Banco: `data/yestrading.db` (SQLite, criado no primeiro boot; fora do git). Para começar do zero, apague a pasta `data/` com o servidor parado.

Em PCs com pouca memória, use `pnpm start`: compila a web uma vez e serve tudo pelo servidor em http://127.0.0.1:4310, sem o Vite nem a recarga automática.

### Rede local e mentor

`pnpm lan` faz o servidor escutar na rede local (o terminal mostra os endereços) e passa a exigir login. Cada pessoa cria a sua conta (aluno ou mentor); a primeira pode assumir os dados que já estavam no PC. O aluno gera um convite na página Conta e o mentor, com o código, passa a ler o diário dele e comentar. Senhas com argon2id; sessão em cookie httpOnly.

### Replay de dados reais

Na abertura do pregão, escolha **Replay de dados reais (CSV)** e importe OHLCV exportado do Profit, MetaTrader ou TradingView. Cada barra vira um caminho por segundo que respeita o OHLC; o futuro fica escondido e dá para avançar **barra a barra**.

### Backup

Na página Conta: exportar e importar todos os seus dados em JSON. `pnpm backup` copia o banco inteiro (todos os usuários) para `data/backups/`, mesmo com o servidor ligado.

### SaaS

O mesmo servidor, publicado na internet: `YES_MODE=saas` com Postgres (`DATABASE_URL`), numa imagem Docker (`Dockerfile`). Login obrigatório, cadastro com Termos, Política de privacidade e Aviso de risco, consentimentos opcionais (estado emocional, IA externa), exclusão da conta e plano Pro pelo Stripe. Passo a passo e variáveis em [`docs/deploy.md`](docs/deploy.md).

## Scripts

| Comando          | O que faz                                                              |
| ---------------- | ---------------------------------------------------------------------- |
| `pnpm dev`       | sobe servidor e web em paralelo, com recarga                           |
| `pnpm start`     | compila a web e serve tudo pelo servidor (leve)                        |
| `pnpm lan`       | como `start`, na rede local e com login                                |
| `pnpm backup`    | cópia consistente do banco em `data/backups/`                          |
| `pnpm e2e`       | E2E e auditoria de acessibilidade (Playwright, usa o Chrome instalado) |
| `pnpm test`      | testes (Vitest + fast-check) de todos os pacotes                       |
| `pnpm test:pg`   | testes do servidor no Postgres embutido (PGlite)                       |
| `pnpm lint`      | ESLint                                                                 |
| `pnpm typecheck` | `tsc` em cada pacote                                                   |
| `pnpm format`    | Prettier                                                               |
| `pnpm build`     | build de produção da web                                               |

## Configuração

Copie `.env.example` para `.env` se quiser mudar porta/host. Nenhuma chave é necessária: o mercado é simulado localmente e não há API externa.

**Coach.** Sem nada configurado, o coach procura um Ollama local (`http://127.0.0.1:11434`) e usa o primeiro modelo instalado; se não houver, responde pelas regras, com os mesmos números do motor. Para outro provedor, defina `LLM_PROVIDER` no `.env` (`openai_compat` para LM Studio e similares, ou `anthropic` com `ANTHROPIC_API_KEY`, opcional: nesse caso os dados dos trades usados nas respostas saem do PC).

## Estrutura

```
apps/web         React + Vite + Tailwind (terminal)
apps/server      Fastify + WebSocket (relógio do mercado, matching, API)
packages/engine  motor puro e determinístico (simulador, ordens, P&L)
packages/coach   métricas, detectores, contrafactuais, orquestração do LLM
packages/shared  tipos, schemas zod, instrumentos e pregões
docs/            arquitetura, status, ADRs, domínio, design tokens
```

Detalhes em [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Licença

Proprietária, y.e.s. Ver [`LICENSE`](LICENSE). Componentes de terceiros mantêm as próprias licenças (ver `THIRD_PARTY.md`).
