# ADR-0006: Plano como fonte do risco, diário por trade e fila de acesso ao banco

Data: 2026-11-29. Estado: aceito.

## Plano de trading

- O plano (`packages/shared/src/plan.ts`) é a **fonte única** dos limites que a corretora aplica (risco por trade, perda diária/semanal, trades por dia, pausa) e das regras de disciplina (mercados, setups, R:R mínimo, janelas proibidas, distância de eventos, estados emocionais bloqueados, modo disciplina).
- As Configurações ficaram só com preferências de execução (confirmação, som, atalhos). Os campos de risco que existiam lá na Fase 1 foram removidos; o servidor ignora o JSON antigo (zod descarta chaves desconhecidas).
- Mudanças no plano valem para o **próximo** pregão; a sessão em andamento guarda o plano com que começou.

## Regras avaliadas por uma função só

`checkEntry` (coach) avalia uma entrada contra o plano. A mesma função alimenta o checklist pré-trade no navegador (✓/✗ ao vivo) e a aderência gravada no diário no servidor, então as duas nunca divergem.

## Diário

- Um registro por trade, gravado **quando o trade fecha** (também durante a sessão), com `upsert` por `sessão:trade` (idempotente na retomada por replay; a lição editada é preservada).
- O registro guarda o `JournalRecord` completo em JSON; métricas e fiscal são calculados no navegador com o coach (funções puras). Na Fase 3 o servidor reutiliza as mesmas funções para as ferramentas do LLM.
- Screenshots: o cliente captura o gráfico (`takeScreenshot`) na entrada e na saída e envia PNG em data URL; o servidor valida a assinatura PNG e grava em `data/screenshots/<sessão>/<trade>-<entrada|saída>.png`, servindo só nomes que casam com uma expressão estrita. Sem o terminal aberto naquele momento, não há imagem.
- Trades de sessões encerradas antes da Fase 2 não estão no diário (não havia checklist nem registro).

## Fila de acesso ao banco

O libsql usa uma conexão única no SQLite local; com uma transação aberta (fim de sessão), qualquer outra consulta falha com `TRANSACTION_ACTIVE`. O `Store` serializa as escritas numa fila e faz as leituras esperarem a escrita em curso. Isso também elimina uma corrida latente da Fase 1 entre o salvamento periódico e o fechamento da sessão.

## Significância

O rótulo estatístico exige pelo menos 30 trades com stop (`MIN_SAMPLE`): com amostras menores o t é instável (caudas gordas) e a tela mostra "ainda não dá para saber".
