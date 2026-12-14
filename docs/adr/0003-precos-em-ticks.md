# ADR-0003: Preços em ticks inteiros e RNG determinístico

Data: 2026-11-28. Estado: aceito.

## Contexto

P&L tem de bater com o cálculo manual e a mesma seed tem de reproduzir o mesmo pregão em PCs diferentes.

## Decisão

- O motor guarda preços como **número inteiro de ticks** (`priceToTicks`/`ticksToPrice`). Conversão para preço só na borda (exibição, contratos).
- Valores monetários são calculados como `ticks × valor do tick` e arredondados à unidade mínima da moeda no ledger (Fase 1).
- RNG: `cyrb128` (texto → 128 bits) + `sfc32`. Só aritmética inteira de 32 bits, portável. `Math.random` e `Date.now` são proibidos no engine por regra de lint.
- Um snapshot golden do RNG está nos testes. Mudá-lo quebra a reprodução de sessões gravadas: exige nova ADR e versão de seed.

## Consequências

- Funções transcendentais (log, sin) na normal de Box–Muller podem, em tese, diferir no último bit entre motores JS. Mitigação na Fase 1: arredondar retornos ao tick antes de acumular, de modo que diferenças de 1 ulp não mudem o preço.
