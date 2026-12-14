# Deploy do modo SaaS

O mesmo servidor do modo local, publicado na internet: um processo Node (API, WebSocket e o front compilado) numa imagem Docker, com Postgres. Decisões em [ADR-0010](adr/0010-saas.md).

## O que o host precisa ter

- **Processo contínuo com WebSocket** (Fly.io, Railway, Render, AWS ECS/Fargate com ALB etc.). Funções serverless (Vercel, Lambda) não servem: o relógio do mercado simulado roda dentro do processo.
- **Uma instância só.** Os pregões em andamento vivem na memória do processo; duas instâncias não compartilham esse estado. Escale verticalmente (memória) e use `YES_MAX_LIVE_SESSIONS` como teto.
- **HTTPS no proxy** do host, repassando `X-Forwarded-Proto`/`X-Forwarded-For` (o servidor confia no proxy no modo SaaS; o cookie de sessão é sempre `Secure`). **Não exponha a porta do app direto à internet**: quem a alcançasse sem passar pelo proxy poderia escrever o próprio IP.
- **Postgres** 14+ (gerenciado pelo host). As migrações rodam sozinhas na subida.
- **Volume** montado em `/data` para os screenshots do diário (sem volume, eles se perdem a cada deploy).

## Dimensionamento

Medido na máquina de desenvolvimento com WebSockets de verdade (`pnpm --filter @yestrading/server ws-load <alunos> <velocidade> <sem|com>`): cada aluno com um pregão aberto e uma conexão, clientes em processos separados, 30 s de relógio. A CPU é a do processo do servidor; o atraso do event loop é o que cada aluno sente nas atualizações.

| Cenário          | CPU do servidor   | Atraso do event loop (p99) | Saída de rede                  | Memória (RSS) |
| ---------------- | ----------------- | -------------------------- | ------------------------------ | ------------- |
| 100 alunos a 60x | ~43% de um núcleo | ~60 ms                     | ~19 KB/s por aluno (~1,8 MB/s) | ~250 MB       |
| 200 alunos a 60x | ~87% de um núcleo | ~130 ms                    | ~19 KB/s por aluno (~3,8 MB/s) | ~300 MB       |
| 200 alunos a 1x  | ~17% de um núcleo | ~70 ms                     | ~1 KB/s por aluno (~0,2 MB/s)  | ~290 MB       |

- **60x é o caso caro**: cerca de **100 alunos simultâneos a 60x por núcleo** mantêm as atualizações fluidas. Acima disso o relógio atrasa (o pregão simulado anda mais devagar que o pedido, sem erro de cálculo). A 1x o limite é bem maior. O teto padrão `YES_MAX_LIVE_SESSIONS=200` supõe que a maioria opera a 1x–10x; com muitos alunos a 60x, use mais CPU ou baixe o teto.
- Cada pregão aberto ocupa ~0,5 MB. Pregões de quem fechou todas as abas pausam sozinhos (`YES_IDLE_PAUSE_SEC`) e não gastam CPU.
- O relógio sozinho (sem os sockets) mede-se com `pnpm --filter @yestrading/server capacity <pregões> <velocidade>`: 200 pregões a 60x com passo p99 de ~11 ms.
- **Compressão do WebSocket** (`YES_WS_COMPRESSION=1`, desligada por padrão): reduz a saída de rede ~5x (19 → ~3,5 KB/s por aluno a 60x), mas custa ~2,5x a CPU do servidor (100 alunos a 60x: 43% → 108% de um núcleo) e, a partir de ~1.800 mensagens/s, passa a limitar a vazão. Ligue só se o tráfego de saída custar mais que CPU no seu host. `pnpm --filter @yestrading/server ws-compression` mede a razão no fluxo real.

## Variáveis de ambiente

Guarde os segredos no cofre de segredos do host, nunca no repositório nem em arquivo versionado.

| Variável                                                                       | Obrigatória            | O que é                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                 | sim                    | `postgres://usuario:senha@host:5432/banco`                                                                                                                                                                                                    |
| `YES_LEGAL_NAME`, `YES_LEGAL_TAX_ID`, `YES_LEGAL_ADDRESS`, `YES_PRIVACY_EMAIL` | sim                    | Controlador dos dados (empresa, CNPJ ou NIF/NIPC, endereço e contato do encarregado/DPO). Aparecem nos Termos e na Política de privacidade; **sem elas o servidor não sobe**.                                                                 |
| `PORT`                                                                         | não                    | Padrão 8080 na imagem.                                                                                                                                                                                                                        |
| `YES_TRUST_PROXY_HOPS`                                                         | não                    | Quantos proxies há na frente do app (padrão 1; use 2 com CDN antes do host). Um número maior que o real deixa o IP ser forjado e fura o limite de tentativas.                                                                                 |
| `YES_IDLE_PAUSE_SEC`                                                           | não                    | Pausa o pregão de quem fechou todas as abas (padrão 120).                                                                                                                                                                                     |
| `YES_MAX_LIVE_SESSIONS`                                                        | não                    | Pregões simultâneos no servidor (padrão 200).                                                                                                                                                                                                 |
| `YES_MAX_DATASETS`                                                             | não                    | Datasets de replay por conta (padrão 20).                                                                                                                                                                                                     |
| `YES_PRO_LLM_QUOTA`                                                            | não                    | Perguntas por mês ao coach com IA no plano Pro (padrão 200).                                                                                                                                                                                  |
| `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, `LLM_MODEL`                     | não                    | Coach com IA para quem é Pro e consentiu. Sem isso, todos usam o coach por regras.                                                                                                                                                            |
| `YES_SMTP_URL`, `YES_MAIL_FROM`                                                | recomendada            | SMTP do provedor de e-mail (`smtps://usuario:senha@smtp.provedor.com:465`) e remetente (`YeStrading <nao-responda@seu-dominio>`). Sem elas, não há confirmação de e-mail nem "Esqueci a senha".                                               |
| `YES_PUBLIC_URL`                                                               | com cobrança ou e-mail | URL pública do app (`https://app.exemplo.com`), usada na volta do pagamento e do portal.                                                                                                                                                      |
| `STRIPE_API_KEY`                                                               | com cobrança           | **Chave restrita** (`rk_live_...`), não a secreta. Permissões: Customers (escrita), Checkout Sessions (escrita), Customer portal (escrita), Subscriptions (escrita, para cancelar na exclusão da conta), Prices (leitura), Charges (leitura). |
| `STRIPE_WEBHOOK_SECRET`                                                        | com cobrança           | Segredo de assinatura do endpoint de webhook (`whsec_...`).                                                                                                                                                                                   |
| `STRIPE_PRICE_PRO_BRL`, `STRIPE_PRICE_PRO_EUR`                                 | com cobrança           | Preços recorrentes de **um** Product "YeStrading Pro" (um Price por moeda). Pelo menos um.                                                                                                                                                    |
| `STRIPE_AUTOMATIC_TAX=1`                                                       | não                    | Liga o Stripe Tax no Checkout. **Só com registro fiscal ativo no Stripe**: sem registro, nada é calculado e não há erro.                                                                                                                      |

Sem as variáveis do Stripe, a cobrança fica desligada: a seção Plano não aparece e ninguém é Pro.

## Stripe

1. Desenvolva e teste num [sandbox](https://docs.stripe.com/sandboxes) do Stripe (separado do modo live), com chaves próprias para desenvolvimento e CI.
2. Crie o Product "YeStrading Pro" e um Price recorrente mensal por moeda (BRL e EUR).
3. Em Configurações → Pagamentos, ligue os meios de pagamento (cartão; Pix na conta brasileira; MB WAY na portuguesa). O app não fixa meios de pagamento: o Checkout mostra os que estiverem ligados.
4. Configure o **Customer portal** (cancelamento no fim do período, troca de cartão, faturas).
5. Crie o endpoint de webhook `https://SEU_HOST/api/billing/webhook` com os eventos:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`, `charge.dispute.created`, `charge.refunded`, `radar.early_fraud_warning.created`.
   Para defesa em profundidade, restrinja o endpoint aos [IPs do Stripe](https://docs.stripe.com/ips) no proxy, se o host permitir.
6. Impostos: venda de serviço digital para consumidores na UE exige IVA (OSS); no Brasil, a emissão de nota fiscal de serviço segue a legislação municipal. Resolva isso com o contador antes de vender; o Stripe Tax só calcula onde houver registro ativo.

Disputas, reembolsos e avisos de fraude chegam ao servidor como **alertas** (tabela `billing_events`, `alert = true`, e log de aviso). Revise-os no painel do Stripe: num aviso de fraude, a prática recomendada é reembolsar e cancelar a assinatura.

## Imagem e primeiro deploy

```sh
docker build -t yestrading .
docker run -p 8080:8080 -v yes-data:/data \
  -e DATABASE_URL=... -e YES_LEGAL_NAME=... -e YES_LEGAL_TAX_ID=... \
  -e YES_LEGAL_ADDRESS=... -e YES_PRIVACY_EMAIL=... \
  yestrading
```

A imagem já define `YES_MODE=saas`, `HOST=0.0.0.0`, `PORT=8080` e um `HEALTHCHECK` em `/api/health` (use o mesmo caminho no health check do host). No CI, a imagem sobe com um Postgres 16 e passa por `apps/server/scripts/smoke-saas.mjs` (HTTP, cookie, CSP, WebSocket, textos legais e exclusão de conta); rode o mesmo script contra o seu deploy.

## Backup

`pnpm backup` é só para SQLite. No Postgres, use o backup do provedor (com retenção definida e coerente com a Política de privacidade) ou `pg_dump`.

## Antes de abrir ao público

- Revisão jurídica dos Termos, da Política de privacidade e do Aviso de risco (`apps/web/src/pages/LegalPage.tsx`). Mudou o texto? Mude a versão em `packages/shared/src/privacy.ts` (`LEGAL_VERSIONS`): quem já tem conta precisa aceitar de novo ao entrar.
- E-mail: configure SPF, DKIM e DMARC do domínio do remetente no provedor, senão confirmações e redefinições de senha caem no spam.
- Teste de carga com o número de alunos esperado (memória por pregão aberto).
