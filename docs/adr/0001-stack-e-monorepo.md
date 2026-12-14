# ADR-0001: Stack e monorepo

Data: 2026-11-28. Estado: aceito.

## Contexto

Produto local-first, custo zero, `pnpm i && pnpm dev` no Windows sem build tools nativas, e preparado para SaaS. O simulador precisa de processo persistente com WebSocket.

## Decisão

- Monorepo pnpm: `apps/web`, `apps/server`, `packages/{engine,coach,shared}`.
- Web: React 19 + Vite 8 + TypeScript + Tailwind 4 + TanStack Query + Zustand. Gráficos com Lightweight Charts (Fase 1).
- Servidor: Node + Fastify 5 + `@fastify/websocket`, executado com `tsx` (sem passo de build).
- Testes: Vitest 5 + fast-check; Playwright no E2E (Fase 4).
- **TypeScript fixado em 6.0.x**: a 7.0 (compilador nativo) já saiu, mas o typescript-eslint 8 ainda exige `<6.1`. Rever quando o typescript-eslint suportar a 7.
- Pacotes internos exportam `.ts` direto, sem build intermediário.
- Fonte auto-hospedada via `@fontsource` (sem Google Fonts em runtime: offline e sem telemetria).
- CI em Ubuntu **e Windows**: lint, format, typecheck, testes e build.

## Consequências

- Não há Next.js/Vercel: serverless não mantém o relógio do mercado nem WebSockets longos.
- Banco SQLite via `@libsql/client` + Drizzle entra na Fase 1 (sem compilação nativa no Windows).
