# ADR-0004: Usuário local na Fase 1 e medidas de segurança

Data: 2026-11-29. Estado: aceito.

## Contexto

O modelo de dados é multiusuário desde já (`user_id` em todas as tabelas), mas login, papel de mentor e modo LAN são da Fase 5. Na Fase 1 o servidor roda só no PC do usuário.

## Decisão

- Um usuário fixo `local`, criado no primeiro boot com contas BRL R$20.000, EUR €10.000 e USD $10.000.
- O servidor escuta só em `127.0.0.1`.
- **CSRF**: toda requisição que altera estado exige o cabeçalho `x-yes-client: 1`. Navegadores só enviam cabeçalho customizado para outra origem após preflight CORS, que o servidor não autoriza.
- **WebSocket**: verificação de `Origin` no upgrade, payload máximo de 16 KiB, limite de 40 mensagens por segundo por conexão.
- **REST**: rate limit global de 300 requisições por minuto (`@fastify/rate-limit`).
- **zod** valida toda entrada (REST e WS) e o cliente também valida o que recebe.

## Pendente (Fase 5)

Auth com argon2id, cookie httpOnly, CSP no servidor de produção, modo LAN com autenticação obrigatória.
