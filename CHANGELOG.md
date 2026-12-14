# Changelog

## [Não lançado]

### Bot de simulação e correções

- bot: pacote `packages/bot` (price action, backtest, simulação com ordens fictícias, sem execução real). Backtest inconclusivo em 15m (0 operações) e em 1h (1 + 1 operações) (`docs/resultados.md`, `docs/resultados-1h.md`).
- server: modo local recusa `Host` desconhecido (DNS rebinding); `trustProxy` limitado ao número de proxies (`YES_TRUST_PROXY_HOPS`); excluir a conta apaga as capturas de tela.
- engine: CSV separado por vírgula não lê mais o ponto decimal como milhar.
- shared: `zonedDate` reaproveita o formatador.

### App completo no navegador

- web/server: build `build:browser` roda o servidor inteiro na página (shims de Fastify e Node, PGlite no IndexedDB, `fetch` e WebSocket atendidos localmente). Publicado de graça na Vercel com todas as funções do modo local, exceto login, mentoria, e-mail, cobrança e coach com IA.

### Foco de mercado e stack de tempos

- coach: `rankMarkets` escolhe UM mercado de foco por país (Brasil/Portugal), contas, risco por trade, custo em % do stop típico, acesso real à bolsa, tipo de produto, prática no diário e plano; até 2 alternativas e "evite por enquanto" com o motivo.
- web: cartão "Seu mercado de foco" na abertura do pregão (o instrumento vem selecionado no foco; ★/alternativa/evitar no seletor; aviso ao escolher fora do foco; "Deixar só este mercado no plano").
- engine: histórico de pregões anteriores por tempo gráfico (sintético pela seed, colado no fechamento/máxima/mínima anteriores; no replay, os dias reais do dataset) e agregação ancorada na abertura do pregão; stack 1D/4H/15m/5m com veredito (alinhado, aguardar gatilho, pullback, conflito, lateral).
- protocolo: `history` no snapshot da sessão.
- web: gráfico com 1D/4H/15m/5m/1m (padrão 5m), "N por vela" e contagem até a vela fechar; painel "Stack de tempos" no terminal; o checklist mostra o stack.
- web: prévia sem servidor vira demonstração (pregão sintético no navegador com foco de mercado, gráfico e stack de tempos).
- engine: histórico sintético ~3,5x mais rápido e sem trechos achatados.
- plano: `followTimeframeStack` (ligado por padrão): entrada contra 1D/4H (ou com os dois em conflito) vira a violação `against_timeframes` no checklist e no diário.

### Depois do SaaS

- e2e: causa da falha intermitente do fluxo do aluno (espera pelo fechamento do onboarding no passo errado) corrigida; web: "Salvando…" no botão final do onboarding.
- coach: oportunidades não operadas também quando a conta ainda não tem trade.
- server: compressão do WebSocket opcional (`YES_WS_COMPRESSION=1`, janela 2^12), desligada por padrão depois de medida; `ws-load` (carga com sockets reais) e `ws-compression`; dimensionamento corrigido com o custo do envio.
- server: pausa por ausência conta a partir da abertura do pregão (antes, um pregão aberto sem aba pausava no primeiro passo).
- coach: scanner de setups incremental (`DayScanner`); com 200 pregões a 60x, o p99 do passo do relógio caiu de 88 ms para ~11 ms. Sinais idênticos.
- coach: oportunidades não operadas no debrief (setups do plano que apareceram sem ser operados, com alvos, stops e o saldo de operar todos).
- server: `pnpm --filter @yestrading/server capacity` e tabela de dimensionamento em `docs/deploy.md`.

### SaaS

- e-mail: SMTP genérico; e-mail no cadastro do SaaS, confirmação por link, "Esqueci a senha" sem enumeração de contas, redefinição que derruba as sessões; Pro exige e-mail confirmado; Privacidade com versão nova.
- web: consultas que ignoravam o status HTTP (tela em branco depois de um 401) passam por `getJson`.
- server: Postgres ao lado do SQLite com o mesmo `Store` (esquema gerado do SQLite, migrações em `drizzle-pg/`), `pnpm test:pg` no PGlite e Postgres 16 real no CI.
- server: modo SaaS (`YES_MODE=saas`): login obrigatório, cookie Secure, HSTS, trust proxy, pausa do pregão sem abas, tetos de pregões e datasets; `Dockerfile` e teste de fumaça da imagem no CI.
- LGPD/RGPD: aceites versionados (Termos com 18+, Privacidade, Risco) e novo aceite quando mudam; estado emocional opcional com retirada que apaga; consentimento para IA externa; exclusão da conta; páginas legais públicas com o controlador configurado.
- cobrança: `PaymentProvider` com Stripe (Checkout de assinatura, portal, webhook verificado e idempotente, alertas de risco, cancelamento na exclusão); plano Pro libera o coach com IA dentro de uma cota mensal.
- web: cadastro com aceites, páginas Termos/Privacidade/Risco, seções Plano e Privacidade na Conta, diálogo de novo aceite, checklist sem a pergunta emocional sem consentimento.
- E2E: instância SaaS no PGlite com um Stripe falso que assina os webhooks (9 testes no total).

### Fase 5

- engine: leitura de CSV (Profit, MetaTrader, TradingView) e pregão de replay por ponte browniana que respeita o OHLC.
- server: datasets, pregão de replay com retomada e "próxima barra"; login com argon2id e cookie httpOnly no modo rede local (`pnpm lan`); mentor por convite com diário em leitura e comentários; export/import completo e `pnpm backup`; front servido pelo servidor com CSP (`pnpm start`).
- web: login, página Conta, replay na abertura do pregão, comentários no diário, seletor pt-BR/pt-PT.
- qualidade: E2E Playwright (fluxo do aluno até o bloqueio por perda diária, coach com LLM falso), auditoria WCAG AA em todas as páginas e nos dois temas, teste de 2 h a 60x sem vazamento; contraste do vermelho do tema escuro corrigido.

### Fase 4

- engine: cenários prontos (tendência, lateral, gap, flash crash, dia de notícia, baixa liquidez) no replay.
- coach: scanner de setups sem olhar o futuro, semáforo de prontidão, bem-estar, score de processo, conquistas por disciplina, drills, desafio de mesa proprietária, apoio que diminui, flashcards SM-2 e currículo com quizzes.
- server: protocolo v3 (modo Treino/Prova, cenário, sinais), trava de bem-estar nas entradas, rotas de treino, currículo, flashcards, prontidão e desafio sincronizado; migração `0003_treino`.
- web: onboarding (quiz de nível → plano → tour), aba Scanner, páginas Treino, Aprender e Prontidão.

### Fase 3

- coach: contexto de mercado sem olhar o futuro, rastro de stops e aumentos por replay, contrafactuais sobre o caminho real do preço, 16 detectores de erro, análise pós-trade e debrief (3 erros mais caros, ponto forte, foco).
- coach: guardrails (recusa de recomendação para o mercado real, sem promessa de retorno) e verificação de que todo número citado pelo LLM veio de uma ferramenta.
- coach: provedores Ollama, compatível com OpenAI e Anthropic (SDK oficial), com queda para o modo só regras.
- server: rotas `/api/coach/*` com chat em streaming (NDJSON) e ferramentas; `.env` carregado na inicialização.
- web: página Coach (chat, provedor, tokens/custo, debrief dia/semana) e análise do coach no detalhe do diário, com links dos trades.

### Fase 2

- Plano de trading estruturado como fonte dos limites da corretora; playbook com 6 setups.
- Checklist pré-trade (modo disciplina) com revisão ao vivo contra o plano.
- Diário automático por trade com aderência, screenshots e lição; exportação CSV.
- Métricas com IC95% por bootstrap, drawdown, gráficos, mapa de calor, significância e custo da indisciplina.
- Simulador fiscal educativo PT/BR.
- Correções: fila de acesso ao banco, campos decimais, amostra mínima na significância.

### Fase 1

- engine: pregão sintético determinístico (GARCH, caudas gordas, regimes, volume em U, notícias, gap), livro L2, barras, indicadores.
- engine: corretora com todos os tipos de ordem, posições FIFO, trades em R com MAE/MFE, ledger de dupla entrada, custos, câmbio, margem, close-out, circuit breakers e zeragem.
- server: SQLite via Drizzle, contas com saldo do ledger, configurações, relógio 1x–60x, pular evento, WebSocket em lote, retomada por replay, rate limit e CSRF.
- web: terminal com gráfico (Lightweight Charts), DOM, boleta risco primeiro, painéis, atalhos e configurações.

### Fase 0

- Monorepo pnpm, CI (Ubuntu + Windows), ESLint, Prettier, Vitest.
- shared: instrumentos, pregões, relógio por fuso, contrato WS/HTTP.
- engine: RNG determinístico, ticks, tamanho de posição.
- coach: estatística em R e significância.
- server: health e WebSocket com heartbeat.
- web: shell do terminal, design tokens, tema e paleta para daltônicos.
