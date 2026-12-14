# ADR-0005: Persistência da sessão por log de comandos + replay

Data: 2026-11-29. Estado: aceito.

## Contexto

Uma sessão gera dezenas de milhares de passos. Gravar o estado completo a cada segundo seria caro, e perder a sessão quando o servidor reinicia seria ruim.

## Decisão

- O motor é determinístico: `seed + config + [(passo, comando)]` reconstrói exatamente o mesmo estado (`SimSession.replay`). Isso é testado com fast-check em 4 instrumentos.
- Durante a sessão, o servidor grava só o log de comandos e o passo atual (a cada 3 s, na pausa e ao fechar).
- Ao reiniciar, sessões `running` são reconstruídas por replay e ficam pausadas.
- Ao encerrar, o resultado final (ordens, execuções, trades e lançamentos do ledger) é gravado em tabelas próprias. O saldo da conta sai da soma dos lançamentos (`initial_minor + Σ cash_delta_minor`).

## Consequências

- Mudar o gerador ou o motor de forma incompatível invalida o replay de sessões antigas em andamento. O snapshot golden do gerador acusa isso nos testes.
- Velocidade e pausa não fazem parte do determinismo (são só ritmo de relógio).
