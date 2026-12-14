# Arquitetura

## Visão geral

```
 navegador (apps/web)                    processo Node persistente (apps/server)
┌──────────────────────────┐   HTTP     ┌──────────────────────────────────────┐
│ React + TanStack Query   │──/api────▶ │ Fastify: auth, REST, validação zod   │
│ Zustand (estado de UI)   │            │                                      │
│ Lightweight Charts (F1)  │◀──/ws────▶ │ WebSocket: eventos em lote (≤20/s)   │
└──────────────────────────┘            │ relógio do mercado (1x…60x, pausa)   │
                                        │        │                             │
                                        │        ▼                             │
                                        │ packages/engine (puro, sem I/O)      │
                                        │ packages/coach  (fatos → LLM narra)  │
                                        │        │                             │
                                        │        ▼                             │
                                        │ SQLite (libsql) via Drizzle (F1)     │
                                        └──────────────────────────────────────┘
```

## Pacotes

| Pacote            | Responsabilidade                                                                                    | Regras                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `packages/shared` | tipos, schemas zod dos contratos HTTP/WS, tabela de instrumentos e pregões, relógio por fuso        | sem dependência de runtime além de zod                                                    |
| `packages/engine` | RNG com seed, simulador de preço e livro, matching, contas, ledger, margem, custos, indicadores     | **puro e determinístico**: sem I/O, sem `Date.now`, sem `Math.random` (o ESLint bloqueia) |
| `packages/coach`  | métricas, significância, detectores de erro, contexto de mercado, contrafactuais, provedores de LLM | camada determinística primeiro; o LLM só explica números vindos das ferramentas           |
| `apps/server`     | processo persistente: relógio, matching, API, WS, persistência                                      | valida toda entrada com zod; escuta em 127.0.0.1 por padrão                               |
| `apps/web`        | terminal: gráfico, DOM, boleta, painéis, diário, analytics                                          | nunca calcula P&L próprio: exibe o que o servidor manda                                   |

Os pacotes internos exportam TypeScript direto (`"exports": "./src/index.ts"`); Vite e tsx compilam na hora. Não há passo de build entre pacotes.

## Contratos

- `PROTOCOL_VERSION` em `packages/shared/src/protocol.ts`. Mudança incompatível incrementa a versão.
- Mensagens WS são uniões discriminadas por `type`, validadas com zod nos dois lados. Mensagem fora do contrato recebe `error` e é descartada.
- O upgrade WS verifica a origem (proteção contra cross-site WebSocket hijacking). Payload máximo de 16 KiB.

## Determinismo

- Seed textual ("código do dia") → `hashSeed` (cyrb128) → `sfc32`. Só aritmética inteira de 32 bits: o mesmo resultado em qualquer plataforma. Um snapshot golden no teste protege contra mudanças acidentais.
- O motor recebe o tempo como entrada; o relógio vive no servidor.
- Preços em ticks inteiros dentro do motor (ADR-0003).

## Segurança (alvo)

Auth local com argon2id, cookie httpOnly, CSRF, rate limit, CSP, zero telemetria, segredos só no servidor. Na Fase 0 só existem o bind em 127.0.0.1, a validação zod e a checagem de origem no WS.

## SaaS depois

SQLite → Postgres (Drizzle abstrai), deploy com WebSockets em VPS/Fly/Railway (não serverless: o simulador precisa de processo persistente), `PaymentProvider`, RGPD/LGPD.
