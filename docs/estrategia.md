# Estratégia do bot, tal como está programada

Os números são os de `packages/bot/bot.config.json` e podem ser mudados. Isto descreve regras, não
promete que elas ganhem: ver `docs/resultados.md`.

A explicação é para a **compra**. A venda é exatamente a mesma lógica sobre o gráfico invertido.

## Palavras usadas

- **Vela:** abertura (O), máxima (H), mínima (L) e fecho (C) de 15 minutos. Só contam velas fechadas.
- **Corpo:** distância entre O e C. **Pavio:** o que sobra para cima ou para baixo.
- **ATR:** tamanho médio das últimas 14 velas. Serve de régua.
- **R:** o que se perde se o stop for atingido, já com custos.

## 1. Topos e fundos (pivôs)

Um topo é uma máxima maior do que as das 2 velas antes e das 2 depois. Só existe **depois** de essas
2 velas fecharem, para o bot nunca usar informação do futuro.

## 2. Estrutura

- **ALTA:** os 2 últimos topos e os 2 últimos fundos sobem pelo menos 0,1 ATR.
- **BAIXA:** o inverso. **LATERAL:** o resto.
- **CHOCH** (mudança de carácter): numa alta, um **fecho** abaixo do último fundo. Um pavio não conta.
  Depois do CHOCH fica LATERAL até se confirmar um fundo novo.

## 3. Zonas

Juntam-se os topos e fundos das últimas 200 velas que estejam a até 0,5 ATR uns dos outros. A zona
vale com 2 toques ou mais e não pode ter mais de 0,75 ATR de largura. Uma zona acima do preço é
resistência; abaixo, suporte.

Pormenor: o agrupamento é feito de baixo para cima na compra e de cima para baixo na venda (por causa
da simetria), por isso os limites mostrados podem diferir ligeiramente entre os dois lados.

## 4. Padrões

| Padrão          | Regra                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Vela de força   | de alta, corpo ≥ 70% da amplitude, amplitude ≥ 1,2 ATR                                                                  |
| Martelo         | pavio de baixo ≥ 2 × corpo, pavio de cima ≤ 15%, corpo ≥ 5%                                                             |
| Engolfo de alta | a anterior é de baixa; a atual é de alta, abre até ao fecho da anterior, fecha acima da abertura dela e tem corpo maior |

## 5. O setup (pullback)

1. **A procurar:** estrutura de ALTA e uma resistência válida.
2. **Rompida:** uma vela de força fecha acima da zona por mais de 0,1 ATR.
3. **Pullback:** entre 2 e 10 velas depois, o preço volta à zona, com o corpo médio do regresso ≤ 50%
   do corpo da vela de rompimento. Um toque logo na primeira vela não conta.
4. **Gatilho:** na zona, fecha um martelo ou um engolfo de alta.
5. **Entrada:** na abertura da vela seguinte.

Anula se: fechar abaixo da zona, passarem 10 velas sem tocar, ou houver CHOCH.

## 6. Stop, alvo e rejeições

- **Stop:** a mínima do pullback menos 0,1 ATR.
- **Alvo:** pelo menos 2 vezes a distância ao stop, afastado até o ganho **líquido** valer 2 vezes a
  perda líquida.
- Não entra se: a abertura já estiver além do stop; o custo total passar 15% do risco; houver uma zona
  contrária antes do alvo.
- Sem stop móvel e sem aumentar a posição.
- Uma vela que toque no stop e no alvo conta como **stop**. Um salto além do stop executa na abertura.

## 7. Risco

| Regra              | Valor                                                                               |
| ------------------ | ----------------------------------------------------------------------------------- |
| Risco por operação | 1% (o código recusa mais de 2%)                                                     |
| Tamanho            | risco em dinheiro ÷ perda por unidade com custos, arredondado para baixo            |
| Alavancagem máxima | 3                                                                                   |
| Posições abertas   | 1                                                                                   |
| Paragem do dia     | 2 stops seguidos ou 3% de perda; também recusa uma entrada que pudesse passar os 3% |
| Paragem total      | queda de 10% desde o máximo; só tu a levantas                                       |
| Dados              | com atraso, buraco ou duplicação, não decide                                        |

Nunca há martingala, preço médio nem aumento de risco depois de perder.

## O que não está feito

- Modo para mercado lateral (o pedido punha-o desligado por omissão).
- Alertas por Telegram ou e-mail (opcionais).
- Saída por tempo: uma posição pode atravessar vários dias.
- Custo de financiamento de posições vendidas.
