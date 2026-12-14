# Mapa da plataforma YeStrading

Feito em 2026-12-07 a partir do código, no ramo `bot-price-action` (partindo de `main`, e654b9b).
Antes de qualquer alteração: **291 testes em 40 ficheiros a passar**, lint e verificação de tipos sem erros.

## O que faz e para quem

Simulador local de day trading com dinheiro fictício, para treino, com um coach de IA (`README.md`).
Existe também um modo SaaS, com contas e cobrança (`docs/adr/0010-saas.md`), e uma versão que corre
inteira no navegador, publicada em https://yestrading.vercel.app.

## Tecnologia

| Ponto             | O que há                                                                    | Prova                                                  |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------------------------------ |
| Linguagem         | TypeScript, monorepo pnpm                                                   | `pnpm-workspace.yaml`, `tsconfig.base.json`            |
| Servidor          | Fastify 5 + WebSocket                                                       | `apps/server/src/app.ts`                               |
| Interface         | React 19, Vite, Tailwind, lightweight-charts                                | `apps/web/package.json`                                |
| Base de dados     | SQLite (local), PostgreSQL (SaaS), PGlite (navegador e testes), via Drizzle | `apps/server/src/store.ts`, `apps/server/src/browser/` |
| Lógica de mercado | Pacote puro e determinístico                                                | `packages/engine/`                                     |
| Alojamento        | Um processo Node em Docker (SaaS); versão estática no navegador             | `Dockerfile`, `docs/deploy.md`                         |

## Preços e velas

- Gerador sintético ao segundo, com regimes e caudas pesadas: `packages/engine/src/market/generator.ts`, explicado em `docs/simulator.md`. Foi desenhado para uma estratégia ao acaso perder depois dos custos.
- Repetição de CSV importado (TradingView, MetaTrader, Profit): `packages/engine/src/market/replay.ts`.
- Um pregão sintético reconstrói-se pela semente e pelo registo de comandos (`docs/adr/0005-persistencia-por-replay.md`); os CSV importados ficam na base de dados.
- **Preços de mercado ao vivo: NÃO EXISTE.**

## Gráficos, indicadores e padrões

- Gráfico com velas, volume, EMA 9, EMA 20 e VWAP; tempos 1D, 4H, 15m, 5m e 1m: `apps/web/src/components/Chart.tsx`, `apps/web/src/lib/timeframes.ts`.
- SMA, EMA, RSI, ATR, MACD, Bollinger, VWAP, volume relativo: `packages/engine/src/indicators.ts`.
- Leitura de tendência por vários tempos: `packages/engine/src/mtf.ts`.
- Detetor de setups por regras (ORB, gap and go, red to green, pullback por EMA, VWAP, reversão): `packages/coach/src/scanner.ts`.
- **Pivôs, zonas de suporte e resistência, padrões de vela, CHOCH: NÃO EXISTE na plataforma** (agora existem no pacote do bot).
- **Backtest: NÃO EXISTE na plataforma** (agora existe no pacote do bot).

## Ordens

`packages/engine/src/broker/session.ts` e `types.ts`: mercado, limite, stop, stop-limite, trailing,
bracket (stop e alvo) e OCO; validade "dia" ou "imediata". Um stop saltado executa no preço do salto;
uma ordem limite só executa quando o preço a atravessa; há zeragem forçada antes do fecho.
**Todas as ordens são simuladas. Não há nenhum caminho de execução real.**

## Contas e custos

- Moedas BRL, EUR e USD, com razão de partidas dobradas; 11 instrumentos fictícios com custos, spread e margens: `packages/shared/src/instruments.ts`.
- CFD com limites de alavancagem europeus, fecho a 50% da margem e proteção de saldo negativo.
- Limites de risco por omissão: 2% no dia, 3R, 5% na semana, 10 operações, pausa depois de 3 perdas (`DEFAULT_RISK_LIMITS`).
- Plano do utilizador: risco por operação 1% (máximo 5%), relação mínima 1,5 (`packages/shared/src/plan.ts`).
- O cálculo de tamanho da boleta **não inclui os custos** (`apps/web/src/lib/ticket.ts`).

## API e autenticação

- REST em `/api/*` e WebSocket em `/ws`. **As ordens só entram pelo WebSocket.** Há um pregão ativo por utilizador.
- Modo local sem login; modo rede e SaaS com palavra-passe (argon2id), cookie `httpOnly` e `SameSite=Strict`, cabeçalho contra CSRF e limite de pedidos.
- Endereço local: `http://127.0.0.1:4310` (depois de `pnpm start`).

## IA e dados que saem do computador

- Coach com Ollama (local, por omissão), API compatível com OpenAI, ou Anthropic. Com um fornecedor externo, dados das operações saem do computador; no SaaS exige consentimento (`packages/coach/`).
- Outras saídas, só no SaaS: Stripe e e-mail (SMTP).

## Testes

291 testes (Vitest) e 9 de ponta a ponta (Playwright, `e2e/`).
Sem cobertura: Stripe real, fornecedor de e-mail real, modelo de IA real, exportações reais de corretoras,
leitor de ecrã e telemóvel, várias instâncias.

## Falhas encontradas

Procurei padrões de segredos nos ficheiros versionados e não encontrei nenhum. Não abri nenhum `.env`.

### Corrigidas neste trabalho (cada uma reproduzida antes)

| Falha                                                                                                             | Efeito                                                                       | Onde                                   |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------- |
| Modo local não verificava o cabeçalho `Host`                                                                      | Um site malicioso podia, por truque de DNS, ler os teus dados pelo navegador | `apps/server/src/app.ts`               |
| O IP do pedido podia ser forjado no SaaS                                                                          | O limite de tentativas de login era contornável                              | `apps/server/src/app.ts`, `saas.ts`    |
| Apagar a conta deixava as capturas de ecrã no disco                                                               | Dados pessoais ficavam depois da exclusão (RGPD)                             | `apps/server/src/app.ts`, `store.ts`   |
| CSV separado por vírgulas lia o ponto decimal como separador de milhares quando a linha acabava num inteiro curto | 101,25 entrava como 10 125, sem aviso                                        | `packages/engine/src/market/replay.ts` |

Também ficou mais rápida a conversão de datas por fuso (`packages/shared/src/clock.ts`).

### Por corrigir (sem urgência)

- Há um ficheiro de resultados de testes versionado: `apps/server/.vitest/json/output.json`.
- Não há limite ao número de capturas de ecrã (4 MB cada): no SaaS dá para encher o disco.
- O registo revela se um nome de utilizador ou e-mail já existe.
- No modo local, importar uma cópia de segurança deixa capturas órfãs.

## Comparação com o pedido

| Parte do pedido              | Reaproveitado                        | Acrescentado                                                 |
| ---------------------------- | ------------------------------------ | ------------------------------------------------------------ |
| Regras de leitura (secção 4) | ATR igual ao do motor (testado)      | Pivôs, estrutura, CHOCH, zonas, padrões, máquina de pullback |
| Risco (secção 5)             | Datas por fuso                       | Tamanho com custos, paragens diária e total                  |
| Dados (secção 6)             | Leitor de CSV do motor               | Velas públicas de BTC/USDT, validação, repetição com espera  |
| Backtest (secção 7)          | Nada: não existia                    | Backtest, métricas, sensibilidade, relatório                 |
| Simulação (secção 9)         | Padrão de persistência por repetição | Simulação local com ordens fictícias                         |

O bot vive num pacote à parte (`packages/bot`) e não altera o funcionamento da plataforma.

## Pergunta que só tu podes responder

**A plataforma tem outros utilizadores ou dinheiro real, ou vai ter?** Há um endereço público.
Hoje é um simulador. Se passar a aceitar ordens ou dinheiro de terceiros, ou a dar recomendações,
operar uma plataforma de investimento exige em regra autorização do regulador (em Portugal, a CMVM;
no Brasil, a CVM). Fala com um advogado antes de a abrir ao público nesses termos.
