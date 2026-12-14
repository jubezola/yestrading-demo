# Resultados do backtest

> Gerado por `pnpm bot backtest`. Um resultado passado não prevê o futuro e isto não é aconselhamento de investimento.

Mercado: BTCUSDT, velas de 1h, 81457 velas, 28 buraco(s) nos dados.

## Veredito

**INCONCLUSIVO (1 operação; são precisas 100)** no desenvolvimento. A validação está mais abaixo.

Estes dados não mostram se a estratégia ganha ou perde. Não há base para a usar com dinheiro.

As tabelas de diagnóstico, no fim do desenvolvimento, servem só para perceber a causa. Têm poucas operações e não provam vantagem nenhuma.

## Custos assumidos

| Custo | Valor | Origem |
| --- | --- | --- |
| Comissão por lado | 0,100% | tabela de comissões spot da Binance, escalão normal |
| Spread total | 0,010% | suposição, POR CONFIRMAR |
| Deslizamento por lado | 0,020% | suposição, POR CONFIRMAR |

Uma operação completa custa cerca de 0,25% do valor negociado. Para esse custo não passar de 15% do risco, o stop tem de estar a pelo menos **1,67%** do preço de entrada.

## Desenvolvimento (primeiros 70%)

Período: 2017-08-17 a 2024-02-23 (57019 velas de 1h).

**Veredito: INCONCLUSIVO (1 operação; são precisas 100).**

| Métrica | Valor |
| --- | --- |
| Operações | 1 |
| Acertos | 0,0% |
| Acerto necessário para empatar (observado) | — |
| Ganho médio | — |
| Perda média | -10,00 |
| Expectativa por operação (R) | -1,000 |
| Intervalo de 95% da expectativa (R) | — |
| Fator de lucro | 0,00 |
| Resultado líquido (capital inicial 1000) | -10,00 (-1,0%) |
| Queda máxima (operações fechadas) | 1,0% |
| Maior sequência de perdas | 1 |
| Duração média de uma operação (horas) | 7,0 |
| Sinais (aceites e rejeitados) | 69 |
| Distância do stop nos sinais (mediana / máxima) | 0,74% / 3,88% |
| Paragem total (queda de 10%) | não |

Comparação:

| Alternativa | Resultado líquido | Queda máxima |
| --- | --- | --- |
| Este bot | -1,0% | 1,0% |
| Não operar | 0,0% | 0,0% |
| Comprar e manter | 1101,9% | 83,9% |

Compras e vendas em separado:

| Lado | Operações | Acertos | Expectativa (R) | Fator de lucro | Líquido |
| --- | --- | --- | --- | --- | --- |
| Compra | 0 | — | — | — | 0,00 |
| Venda | 1 | 0,0% | -1,000 | 0,00 | -10,00 |

Porque os sinais foram rejeitados:

| Motivo | Vezes |
| --- | --- |
| custo acima de 15% do risco | 59 |
| há uma zona contrária antes do alvo | 9 |

Como as operações fecharam:

| Saída | Vezes |
| --- | --- |
| stop | 1 |

Resultado por mês:

| Mês | Operações | Líquido |
| --- | --- | --- |
| 2017-08 | 0 | 0,00 |
| 2017-09 | 0 | 0,00 |
| 2017-10 | 0 | 0,00 |
| 2017-11 | 0 | 0,00 |
| 2017-12 | 0 | 0,00 |
| 2018-01 | 0 | 0,00 |
| 2018-02 | 0 | 0,00 |
| 2018-03 | 0 | 0,00 |
| 2018-04 | 0 | 0,00 |
| 2018-05 | 0 | 0,00 |
| 2018-06 | 0 | 0,00 |
| 2018-07 | 0 | 0,00 |
| 2018-08 | 0 | 0,00 |
| 2018-09 | 0 | 0,00 |
| 2018-10 | 0 | 0,00 |
| 2018-11 | 1 | -10,00 |
| 2018-12 | 0 | 0,00 |
| 2019-01 | 0 | 0,00 |
| 2019-02 | 0 | 0,00 |
| 2019-03 | 0 | 0,00 |
| 2019-04 | 0 | 0,00 |
| 2019-05 | 0 | 0,00 |
| 2019-06 | 0 | 0,00 |
| 2019-07 | 0 | 0,00 |
| 2019-08 | 0 | 0,00 |
| 2019-09 | 0 | 0,00 |
| 2019-10 | 0 | 0,00 |
| 2019-11 | 0 | 0,00 |
| 2019-12 | 0 | 0,00 |
| 2020-01 | 0 | 0,00 |
| 2020-02 | 0 | 0,00 |
| 2020-03 | 0 | 0,00 |
| 2020-04 | 0 | 0,00 |
| 2020-05 | 0 | 0,00 |
| 2020-06 | 0 | 0,00 |
| 2020-07 | 0 | 0,00 |
| 2020-08 | 0 | 0,00 |
| 2020-09 | 0 | 0,00 |
| 2020-10 | 0 | 0,00 |
| 2020-11 | 0 | 0,00 |
| 2020-12 | 0 | 0,00 |
| 2021-01 | 0 | 0,00 |
| 2021-02 | 0 | 0,00 |
| 2021-03 | 0 | 0,00 |
| 2021-04 | 0 | 0,00 |
| 2021-05 | 0 | 0,00 |
| 2021-06 | 0 | 0,00 |
| 2021-07 | 0 | 0,00 |
| 2021-08 | 0 | 0,00 |
| 2021-09 | 0 | 0,00 |
| 2021-10 | 0 | 0,00 |
| 2021-11 | 0 | 0,00 |
| 2021-12 | 0 | 0,00 |
| 2022-01 | 0 | 0,00 |
| 2022-02 | 0 | 0,00 |
| 2022-03 | 0 | 0,00 |
| 2022-04 | 0 | 0,00 |
| 2022-05 | 0 | 0,00 |
| 2022-06 | 0 | 0,00 |
| 2022-07 | 0 | 0,00 |
| 2022-08 | 0 | 0,00 |
| 2022-09 | 0 | 0,00 |
| 2022-10 | 0 | 0,00 |
| 2022-11 | 0 | 0,00 |
| 2022-12 | 0 | 0,00 |
| 2023-01 | 0 | 0,00 |
| 2023-02 | 0 | 0,00 |
| 2023-03 | 0 | 0,00 |
| 2023-04 | 0 | 0,00 |
| 2023-05 | 0 | 0,00 |
| 2023-06 | 0 | 0,00 |
| 2023-07 | 0 | 0,00 |
| 2023-08 | 0 | 0,00 |
| 2023-09 | 0 | 0,00 |
| 2023-10 | 0 | 0,00 |
| 2023-11 | 0 | 0,00 |
| 2023-12 | 0 | 0,00 |
| 2024-01 | 0 | 0,00 |
| 2024-02 | 0 | 0,00 |

### Sensibilidade (um parâmetro de cada vez, ±20%)

| Variação | Operações | Acertos | Expectativa (R) | Líquido | Queda máx. |
| --- | --- | --- | --- | --- | --- |
| base | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| atrPeriod = 11 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| atrPeriod = 17 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| pivotWing = 1 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| pivotWing = 3 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| structureMinDiffAtr = 0.08 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| structureMinDiffAtr = 0.12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| zoneLookback = 160 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| zoneLookback = 240 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| zoneToleranceAtr = 0.4 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| zoneToleranceAtr = 0.6 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| zoneMaxWidthAtr = 0.6 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| zoneMaxWidthAtr = 0.9 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| zoneMinTouches = 3 | 3 | 0,0% | -1,000 | -3,0% | 3,0% |
| zoneBreakAtr = 0.08 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| zoneBreakAtr = 0.12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| strongBodyPct = 0.56 | 2 | 50,0% | 0,500 | 1,0% | 1,0% |
| strongBodyPct = 0.84 | 0 | — | — | 0,0% | 0,0% |
| strongRangeAtr = 0.96 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| strongRangeAtr = 1.44 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerWickBody = 1.6 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerWickBody = 2.4 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerOppositeWickPct = 0.12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerOppositeWickPct = 0.18 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerMinBodyPct = 0.04 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| hammerMinBodyPct = 0.06 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| pullbackMin = 1 | 2 | 50,0% | 0,500 | 1,0% | 1,0% |
| pullbackMin = 3 | 0 | — | — | 0,0% | 0,0% |
| pullbackMax = 8 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| pullbackMax = 12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| pullbackBodyRatio = 0.4 | 0 | — | — | 0,0% | 0,0% |
| pullbackBodyRatio = 0.6 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| stopBufferAtr = 0.08 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| stopBufferAtr = 0.12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| minNetRR = 1.6 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| minNetRR = 2.4 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| maxCostRiskPct = 0.12 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |
| maxCostRiskPct = 0.18 | 2 | 0,0% | -1,000 | -2,0% | 2,0% |
| custos ×2 | 1 | 0,0% | -1,000 | -1,0% | 1,0% |

### Diagnóstico (não é a estratégia)

| Variação | Operações | Acertos | Expectativa (R) | Líquido | Queda máx. |
| --- | --- | --- | --- | --- | --- |
| Sem custos e sem paragem total | 10 | 20,0% | -0,400 | -4,0% | 4,0% |
| Com custos, sem o filtro dos 15% e sem paragem total | 8 | 12,5% | -0,625 | -4,9% | 4,9% |

- Sem custos e sem paragem total: 59 sinais rejeitados por haver uma zona contrária antes do alvo.
- Com custos, sem o filtro dos 15% e sem paragem total: 61 sinais rejeitados por haver uma zona contrária antes do alvo.

## Validação (últimos 30%)

Corrida uma única vez, em 2026-12-07T13:19:42.810Z.

Período: 2024-02-23 a 2026-12-07 (24438 velas de 1h).

**Veredito: INCONCLUSIVO (1 operação; são precisas 100).**

| Métrica | Valor |
| --- | --- |
| Operações | 1 |
| Acertos | 0,0% |
| Acerto necessário para empatar (observado) | — |
| Ganho médio | — |
| Perda média | -9,99 |
| Expectativa por operação (R) | -1,000 |
| Intervalo de 95% da expectativa (R) | — |
| Fator de lucro | 0,00 |
| Resultado líquido (capital inicial 1000) | -9,99 (-1,0%) |
| Queda máxima (operações fechadas) | 1,0% |
| Maior sequência de perdas | 1 |
| Duração média de uma operação (horas) | 15,0 |
| Sinais (aceites e rejeitados) | 51 |
| Distância do stop nos sinais (mediana / máxima) | 0,65% / 1,80% |
| Paragem total (queda de 10%) | não |

Comparação:

| Alternativa | Resultado líquido | Queda máxima |
| --- | --- | --- |
| Este bot | -1,0% | 1,0% |
| Não operar | 0,0% | 0,0% |
| Comprar e manter | -8,8% | 67,2% |

Compras e vendas em separado:

| Lado | Operações | Acertos | Expectativa (R) | Fator de lucro | Líquido |
| --- | --- | --- | --- | --- | --- |
| Compra | 0 | — | — | — | 0,00 |
| Venda | 1 | 0,0% | -1,000 | 0,00 | -9,99 |

Porque os sinais foram rejeitados:

| Motivo | Vezes |
| --- | --- |
| custo acima de 15% do risco | 50 |

Como as operações fecharam:

| Saída | Vezes |
| --- | --- |
| stop | 1 |

Resultado por mês:

| Mês | Operações | Líquido |
| --- | --- | --- |
| 2024-02 | 0 | 0,00 |
| 2024-03 | 0 | 0,00 |
| 2024-04 | 0 | 0,00 |
| 2024-05 | 0 | 0,00 |
| 2024-06 | 0 | 0,00 |
| 2024-07 | 0 | 0,00 |
| 2024-08 | 0 | 0,00 |
| 2024-09 | 0 | 0,00 |
| 2024-10 | 0 | 0,00 |
| 2024-11 | 0 | 0,00 |
| 2024-12 | 1 | -9,99 |
| 2025-01 | 0 | 0,00 |
| 2025-02 | 0 | 0,00 |
| 2025-03 | 0 | 0,00 |
| 2025-04 | 0 | 0,00 |
| 2025-05 | 0 | 0,00 |
| 2025-06 | 0 | 0,00 |
| 2025-07 | 0 | 0,00 |
| 2025-08 | 0 | 0,00 |
| 2025-09 | 0 | 0,00 |
| 2025-10 | 0 | 0,00 |
| 2025-11 | 0 | 0,00 |
| 2025-12 | 0 | 0,00 |
| 2026-01 | 0 | 0,00 |
| 2026-02 | 0 | 0,00 |
| 2026-03 | 0 | 0,00 |
| 2026-04 | 0 | 0,00 |
| 2026-05 | 0 | 0,00 |
| 2026-06 | 0 | 0,00 |
| 2026-07 | 0 | 0,00 |
| 2026-08 | 0 | 0,00 |
| 2026-09 | 0 | 0,00 |
| 2026-10 | 0 | 0,00 |
| 2026-11 | 0 | 0,00 |
| 2026-12 | 0 | 0,00 |

![Curva de capital](resultados-curva-1h.svg)
