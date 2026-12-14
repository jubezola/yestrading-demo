# Resultados do backtest

> Gerado por `pnpm bot backtest`. Um resultado passado não prevê o futuro e isto não é aconselhamento de investimento.

Mercado: BTCUSDT, velas de 15m, 70133 velas, 0 buraco(s) nos dados.

## Veredito

**INCONCLUSIVO (0 operações; são precisas 100)** no desenvolvimento. A validação está mais abaixo.

Estes dados não mostram se a estratégia ganha ou perde. Não há base para a usar com dinheiro.

O bot não chegou a operar: o maior stop pedido pela estratégia ficou a 1,64% do preço e o filtro de custo exige pelo menos 1,67%. Um resultado de 0% é não ter operado, não é ter batido o "comprar e manter".

As tabelas de diagnóstico, no fim do desenvolvimento, servem só para perceber a causa. Têm poucas operações e não provam vantagem nenhuma.

## Custos assumidos

| Custo | Valor | Origem |
| --- | --- | --- |
| Comissão por lado | 0,100% | tabela de comissões spot da Binance, escalão normal |
| Spread total | 0,010% | suposição, POR CONFIRMAR |
| Deslizamento por lado | 0,020% | suposição, POR CONFIRMAR |

Uma operação completa custa cerca de 0,25% do valor negociado. Para esse custo não passar de 15% do risco, o stop tem de estar a pelo menos **1,67%** do preço de entrada.

## Desenvolvimento (primeiros 70%)

Período: 2024-12-06 a 2026-05-02 (49093 velas de 15m).

**Veredito: INCONCLUSIVO (0 operações; são precisas 100).**

| Métrica | Valor |
| --- | --- |
| Operações | 0 |
| Acertos | — |
| Acerto necessário para empatar (observado) | — |
| Ganho médio | — |
| Perda média | — |
| Expectativa por operação (R) | — |
| Intervalo de 95% da expectativa (R) | — |
| Fator de lucro | — |
| Resultado líquido (capital inicial 1000) | 0,00 (0,0%) |
| Queda máxima (operações fechadas) | 0,0% |
| Maior sequência de perdas | 0 |
| Duração média de uma operação (horas) | — |
| Sinais (aceites e rejeitados) | 113 |
| Distância do stop nos sinais (mediana / máxima) | 0,31% / 1,64% |
| Paragem total (queda de 10%) | não |

Comparação:

| Alternativa | Resultado líquido | Queda máxima |
| --- | --- | --- |
| Este bot | 0,0% | 0,0% |
| Não operar | 0,0% | 0,0% |
| Comprar e manter | -21,4% | 52,2% |

Compras e vendas em separado:

| Lado | Operações | Acertos | Expectativa (R) | Fator de lucro | Líquido |
| --- | --- | --- | --- | --- | --- |
| Compra | 0 | — | — | — | 0,00 |
| Venda | 0 | — | — | — | 0,00 |

Porque os sinais foram rejeitados:

| Motivo | Vezes |
| --- | --- |
| custo acima de 15% do risco | 113 |

Resultado por mês:

| Mês | Operações | Líquido |
| --- | --- | --- |
| 2024-12 | 0 | 0,00 |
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

### Sensibilidade (um parâmetro de cada vez, ±20%)

| Variação | Operações | Acertos | Expectativa (R) | Líquido | Queda máx. |
| --- | --- | --- | --- | --- | --- |
| base | 0 | — | — | 0,0% | 0,0% |
| atrPeriod = 11 | 0 | — | — | 0,0% | 0,0% |
| atrPeriod = 17 | 0 | — | — | 0,0% | 0,0% |
| pivotWing = 1 | 0 | — | — | 0,0% | 0,0% |
| pivotWing = 3 | 0 | — | — | 0,0% | 0,0% |
| structureMinDiffAtr = 0.08 | 0 | — | — | 0,0% | 0,0% |
| structureMinDiffAtr = 0.12 | 0 | — | — | 0,0% | 0,0% |
| zoneLookback = 160 | 0 | — | — | 0,0% | 0,0% |
| zoneLookback = 240 | 0 | — | — | 0,0% | 0,0% |
| zoneToleranceAtr = 0.4 | 0 | — | — | 0,0% | 0,0% |
| zoneToleranceAtr = 0.6 | 0 | — | — | 0,0% | 0,0% |
| zoneMaxWidthAtr = 0.6 | 0 | — | — | 0,0% | 0,0% |
| zoneMaxWidthAtr = 0.9 | 0 | — | — | 0,0% | 0,0% |
| zoneMinTouches = 3 | 0 | — | — | 0,0% | 0,0% |
| zoneBreakAtr = 0.08 | 0 | — | — | 0,0% | 0,0% |
| zoneBreakAtr = 0.12 | 0 | — | — | 0,0% | 0,0% |
| strongBodyPct = 0.56 | 0 | — | — | 0,0% | 0,0% |
| strongBodyPct = 0.84 | 0 | — | — | 0,0% | 0,0% |
| strongRangeAtr = 0.96 | 0 | — | — | 0,0% | 0,0% |
| strongRangeAtr = 1.44 | 0 | — | — | 0,0% | 0,0% |
| hammerWickBody = 1.6 | 0 | — | — | 0,0% | 0,0% |
| hammerWickBody = 2.4 | 0 | — | — | 0,0% | 0,0% |
| hammerOppositeWickPct = 0.12 | 0 | — | — | 0,0% | 0,0% |
| hammerOppositeWickPct = 0.18 | 0 | — | — | 0,0% | 0,0% |
| hammerMinBodyPct = 0.04 | 0 | — | — | 0,0% | 0,0% |
| hammerMinBodyPct = 0.06 | 0 | — | — | 0,0% | 0,0% |
| pullbackMin = 1 | 0 | — | — | 0,0% | 0,0% |
| pullbackMin = 3 | 0 | — | — | 0,0% | 0,0% |
| pullbackMax = 8 | 0 | — | — | 0,0% | 0,0% |
| pullbackMax = 12 | 0 | — | — | 0,0% | 0,0% |
| pullbackBodyRatio = 0.4 | 0 | — | — | 0,0% | 0,0% |
| pullbackBodyRatio = 0.6 | 0 | — | — | 0,0% | 0,0% |
| stopBufferAtr = 0.08 | 0 | — | — | 0,0% | 0,0% |
| stopBufferAtr = 0.12 | 0 | — | — | 0,0% | 0,0% |
| minNetRR = 1.6 | 0 | — | — | 0,0% | 0,0% |
| minNetRR = 2.4 | 0 | — | — | 0,0% | 0,0% |
| maxCostRiskPct = 0.12 | 0 | — | — | 0,0% | 0,0% |
| maxCostRiskPct = 0.18 | 0 | — | — | 0,0% | 0,0% |
| custos ×2 | 0 | — | — | 0,0% | 0,0% |

### Diagnóstico (não é a estratégia)

| Variação | Operações | Acertos | Expectativa (R) | Líquido | Queda máx. |
| --- | --- | --- | --- | --- | --- |
| Sem custos e sem paragem total | 19 | 36,8% | 0,105 | 2,4% | 2,9% |
| Com custos, sem o filtro dos 15% e sem paragem total | 13 | 30,8% | -0,077 | -1,1% | 4,0% |

- Sem custos e sem paragem total: 94 sinais rejeitados por haver uma zona contrária antes do alvo.
- Com custos, sem o filtro dos 15% e sem paragem total: 100 sinais rejeitados por haver uma zona contrária antes do alvo.

## Validação (últimos 30%)

Corrida uma única vez, em 2026-12-07T12:59:48.619Z.

Período: 2026-05-02 a 2026-12-07 (21040 velas de 15m).

**Veredito: INCONCLUSIVO (0 operações; são precisas 100).**

| Métrica | Valor |
| --- | --- |
| Operações | 0 |
| Acertos | — |
| Acerto necessário para empatar (observado) | — |
| Ganho médio | — |
| Perda média | — |
| Expectativa por operação (R) | — |
| Intervalo de 95% da expectativa (R) | — |
| Fator de lucro | — |
| Resultado líquido (capital inicial 1000) | 0,00 (0,0%) |
| Queda máxima (operações fechadas) | 0,0% |
| Maior sequência de perdas | 0 |
| Duração média de uma operação (horas) | — |
| Sinais (aceites e rejeitados) | 42 |
| Distância do stop nos sinais (mediana / máxima) | 0,29% / 1,39% |
| Paragem total (queda de 10%) | não |

Comparação:

| Alternativa | Resultado líquido | Queda máxima |
| --- | --- | --- |
| Este bot | 0,0% | 0,0% |
| Não operar | 0,0% | 0,0% |
| Comprar e manter | -40,2% | 52,6% |

Compras e vendas em separado:

| Lado | Operações | Acertos | Expectativa (R) | Fator de lucro | Líquido |
| --- | --- | --- | --- | --- | --- |
| Compra | 0 | — | — | — | 0,00 |
| Venda | 0 | — | — | — | 0,00 |

Porque os sinais foram rejeitados:

| Motivo | Vezes |
| --- | --- |
| custo acima de 15% do risco | 42 |

Resultado por mês:

| Mês | Operações | Líquido |
| --- | --- | --- |
| 2026-05 | 0 | 0,00 |
| 2026-06 | 0 | 0,00 |
| 2026-07 | 0 | 0,00 |
| 2026-08 | 0 | 0,00 |
| 2026-09 | 0 | 0,00 |
| 2026-10 | 0 | 0,00 |
| 2026-11 | 0 | 0,00 |
| 2026-12 | 0 | 0,00 |

![Curva de capital](resultados-curva.svg)
