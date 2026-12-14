# ADR-0009: Multiusuário local, replay de CSV, i18n e E2E

Data: 2026-12-05. Estado: aceito. Substitui a seção "Pendente (Fase 5)" da ADR-0004.

## Login e multiusuário

- **Modo local** (padrão, `127.0.0.1`): sem login; tudo pertence ao usuário `local`, como antes.
- **Modo com login**: `pnpm lan` (escuta em `0.0.0.0`) ou `YES_AUTH=1`. Toda rota e o WebSocket exigem sessão.
- Senhas com **argon2id via hash-wasm** (WASM: nada para compilar no Windows), parâmetros da OWASP (19 MiB, t=2, p=1). Usuário inexistente também paga uma verificação, para o tempo de resposta não revelar quem existe. Rate limit de 10 tentativas por minuto em login e cadastro.
- Sessão: token aleatório de 256 bits num cookie **httpOnly, SameSite=Strict** (Secure em HTTPS); o banco guarda só o SHA-256. Expira em 30 dias. O CSRF continua pelo cabeçalho `x-yes-client`.
- A primeira conta criada no modo com login pode **assumir os dados do usuário `local`** (para quem já usava o app sozinho).
- O WebSocket aceita a mesma origem do pedido (o front servido pelo próprio servidor na LAN), além das origens de desenvolvimento.
- **Mentor**: o aluno gera um convite (10 caracteres, uso único, 24 h). O mentor lê o diário e as imagens do aluno e comenta; não opera nem altera nada. O aluno pode remover o vínculo.
- O front compilado servido pelo servidor (`pnpm start`/`lan`) leva CSP sem scripts externos nem inline, `frame-ancestors 'none'`, `nosniff`, `no-referrer`.

## Replay

- O CSV é lido no servidor (`engine/market/replay.ts`): formato detectado (TradingView unix, MetaTrader com tab, Profit com `;` e decimal com vírgula), fuso validado, OHLC inconsistente recusado com o número da linha, duplicados e ordem invertida tratados.
- Cada barra vira um caminho de 1 s por **ponte browniana** que abre em O, fecha em C e toca exatamente H e L (propriedade testada com fast-check). O caminho de uma barra só depende dela e da seed: o futuro não vaza.
- O dataset fica no banco (barras em JSON) e o `SessionConfig` guarda `replay: { datasetId, date }`; a retomada por replay do log monta o mesmo dia. Apagar o dataset é recusado com o pregão aberto; depois, os trades continuam no diário sem a análise de mercado do coach.
- O pregão de replay usa a data de hoje (diário, debrief e limites semanais contam o dia do treino); só os preços vêm do dia histórico. Sem calendário de notícias.
- `MarketDataProvider` para dados ao vivo continua fora do escopo (PROMPT §4).

## i18n

- pt-BR e pt-PT são variantes da mesma língua: os textos são escritos em pt-BR e, em pt-PT, um adaptador aplica um glossário de vocabulário (com concordância para "pregão → sessão") a todo texto renderizado, inclusive o que vem do servidor. Números, moedas e datas usam o `Intl` do locale. Detectado pelo navegador, com seletor no cabeçalho. Inglês fica para quando houver catálogo de mensagens.

## E2E e acessibilidade

- Playwright com o **Chrome instalado** (`channel: 'chrome'`, sem baixar navegador) e o servidor servindo o front compilado num banco temporário, mais um Ollama falso para o coach com LLM. Roda também no CI (Ubuntu e Windows).
- Auditoria **axe-core WCAG 2.1 A/AA** em todas as páginas, nos dois temas, e na tela de entrada. O vermelho de baixa do tema escuro foi clareado (`#E8645C` → `#EE736B`) para passar de 4,5:1 também sobre `raised`.
- Performance: teste de 2 h de relógio a 60x no servidor (13 pregões, ~145 mil mensagens) com heap estável depois de coleta forçada.
