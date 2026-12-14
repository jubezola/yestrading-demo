# Simulador de mercado

Código: `packages/engine/src/market/` (gerador, livro, calendário, barras) e `packages/engine/src/broker/` (corretora).
Testes de calibração: `packages/engine/src/market/generator.test.ts`.

## Princípio

O simulador treina mecânica, risco e disciplina. Ele **não pode ser mais fácil que o mercado real**: os efeitos estatísticos são pequenos e uma estratégia aleatória perde depois dos custos. Setups devem ser validados no replay de dados reais (Fase 5).

## Determinismo

- Seed textual ("código do dia") → `hashSeed` (cyrb128) → `sfc32`. Instrumento entra na seed (`seed|símbolo`), então o mesmo código gera pregões diferentes para WINSIM e LISSIM, mas o mesmo pregão para duas pessoas com o mesmo código.
- O calendário de notícias depende só da seed e do pregão (todos os instrumentos da B3 veem as mesmas notícias no mesmo dia).
- Preços em ticks inteiros com arredondamento estocástico (ADR-0003). Um snapshot golden protege contra mudanças acidentais.
- A sessão inteira (mercado + corretora) é reproduzível a partir de `seed + log de comandos com o passo de cada um`. O servidor usa isso para retomar sessões depois de reiniciar (ADR-0005).

## Modelo do preço (resolução de 1 segundo)

| Componente               | Implementação                                                                                                    | Parâmetro                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Volatilidade base        | σ de 1 min = vol. diária ÷ √(minutos do pregão)                                                                  | `sim.dailyVol` por instrumento                                |
| Clusters de volatilidade | GARCH(1,1) por minuto, α = 0,10, β = 0,85, teto de 6× a variância base                                           | —                                                             |
| Caudas gordas            | t de Student com ν = 4, normalizada para variância 1                                                             | —                                                             |
| Sazonalidade em U        | multiplicador 0,55 + 1,3·e^(−t/25) + 0,9·e^(−(T−t)/25), normalizado para variância média 1                       | plano para cripto (24 h)                                      |
| Regimes ocultos          | lateral (40%), tendência de alta (20%), de baixa (20%), alta volatilidade (20%); troca com prob. 1/40 por minuto | deriva de tendência = 0,06·σ do minuto (pequena de propósito) |
| Reversão em lateral      | −0,03 × (log-preço − âncora) por minuto; âncora com meia-vida de 30 min                                          | —                                                             |
| Notícias                 | salto t-Student × 3σ (metade para impacto médio) e volatilidade × (1 + 2,5·e^(−s/180))                           | calendário fictício por pregão                                |
| Gap de abertura          | t-Student × 0,35 × vol. diária sobre o fechamento anterior                                                       | `referencePrice`                                              |

## Microestrutura

- **Spread** (ticks) = base × (1 + 1,2·e^(−t/300) na abertura + alargamento de notícia + 0,6 × excesso de volatilidade) × ruído; mínimo 1 tick. Alarga 30 s antes de notícias.
- **Livro L2**: 10 níveis por lado (até 200 para ordens grandes), tamanho = profundidade base × liquidez × (0,6 + 0,12·nível) × lognormal. Liquidez cai com spread largo e notícia.
- **Ordem a mercado** consome o livro nível a nível (slippage).
- **Limite em repouso** só executa quando o preço negocia **através** dele (fila conservadora). Participação máxima de 50% do volume do segundo (execuções parciais).
- **Stop** vira ordem a mercado ao ser tocado e executa no livro: num gap, sai no preço do gap.
- **Stop-limite** vira limite ao ser tocado; o limite ativado num gap só vale contra o preço atual, então pode não executar.
- Ordens do usuário não consomem o livro sintético (somos pequenos frente ao mercado).

## Cenários prontos (Fase 4)

O cenário entra no `SessionConfig` (e portanto no replay). "auto" é o pregão normal; os demais usam um RNG próprio (`seed|símbolo|cenário`), então o pregão "auto" de uma seed continua idêntico.

| Cenário                 | Efeito                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Tendência de alta/baixa | regime de tendência em ~85% das trocas e drift 2× o normal (ainda pequeno frente ao ruído)                               |
| Lateral                 | só regime lateral, reversão à âncora 2× mais forte                                                                       |
| Gap                     | abertura a 1,2–1,8 σ diário do fechamento anterior                                                                       |
| Flash crash             | queda de ~2,5 σ diário em 5 min entre 30% e 70% do pregão, recupera metade em 15 min; spread largo e livro raso na queda |
| Dia de notícia          | todos os eventos com impacto alto e choque 2×                                                                            |
| Baixa liquidez          | spread 2×, profundidade 0,4× e volume 0,35×                                                                              |

Testes: `packages/engine/src/market/scenarios.test.ts`.

## Calibração verificada nos testes

| Propriedade                       | Teste                                                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Volatilidade diária perto do alvo | desvio dos retornos diários entre 0,4× e 2,5× o alvo (12 seeds)                                                                                                                   |
| Clusters                          | autocorrelação média dos retornos de 1 min ao quadrado > 0,05                                                                                                                     |
| Caudas gordas                     | curtose dos retornos de 1 min > 4 (normal = 3)                                                                                                                                    |
| Volume em U                       | volume médio na 1ª e na última meia hora > 1,3× o do almoço                                                                                                                       |
| Spread em notícia                 | spread no instante da notícia > spread 15 min antes                                                                                                                               |
| **Sem almoço grátis**             | 30 pregões de WINSIM, entradas aleatórias a mercado com stop e alvo simétricos de 200 pts: \|t\| do R bruto < 3 e média bruta \|·\| < 0,1R; média líquida < 0 e menor que a bruta |

## Custos padrão (configuráveis em `packages/shared/src/instruments.ts`)

| Instrumento     | Corretagem                     | Emolumentos/taxas                                                       |
| --------------- | ------------------------------ | ----------------------------------------------------------------------- |
| WINSIM          | 0                              | R$0,25 por contrato por lado (aproximado)                               |
| WDOSIM          | 0                              | R$1,10 por contrato por lado (aproximado)                               |
| MESSIM / MNQSIM | US$0,50 por contrato           | US$0,35 por contrato                                                    |
| BRSIM3          | 0                              | 0,023% do nocional                                                      |
| LISSIM          | €2,00 por ordem                | 0,005% do nocional                                                      |
| USSIM           | US$0,005 por ação, mínimo US$1 | —                                                                       |
| CFDs            | spread                         | financiamento anual configurado, ainda não aplicado (sessões de um dia) |

Câmbio fictício fixo: US$1 = R$5,50, €1 = R$6,00, spread de 0,5% contra o cliente em cada conversão.

## Limitações conhecidas

- Feriados não são simulados.
- CFDs: o financiamento overnight está na tabela, mas não é cobrado porque toda sessão termina zerada no mesmo dia.
- Margens da B3 e de micro futuros são referências a confirmar.
- Sem pré-abertura/leilão: o pregão começa já em negociação contínua.
