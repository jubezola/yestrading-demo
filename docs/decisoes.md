# Decisões, suposições e problemas do pedido

2026-12-07. Pediste "faz o que achar melhor se continuar funcional": estas escolhas são minhas e podes
revertê-las.

## Decisões

| Decisão                                             | Porquê                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| TypeScript em `packages/bot`, não Python            | O pedido diz as duas coisas; segui a regra de respeitar a linguagem do projeto |
| Configuração em JSON                                | Sem dependências novas                                                         |
| Venda = compra sobre o gráfico invertido            | Garante a simetria e há um teste que a prova                                   |
| Persistência por repetição na simulação             | O mesmo padrão do servidor (ADR-0005): reiniciar não duplica nada              |
| Recusar entradas que pudessem passar os 3% do dia   | Com risco de 2%, o limite diário podia ser ultrapassado                        |
| Corrigi 4 falhas da plataforma                      | Só as que consegui reproduzir (ver `mapa-plataforma.md`)                       |
| Não otimizei a estratégia depois de ver o resultado | Ajustar até parecer bom produz um resultado falso                              |

## Suposições (POR CONFIRMAR)

- Spread de 0,010% e deslizamento de 0,020% por lado: são estimativas minhas, não medições.
- Comissão de 0,100% por lado: escalão normal spot da Binance; confirma a da tua conta.
- Capital fictício de 1000 USDT e fuso `Europe/Lisbon` para o "dia".
- Passo e mínimo de ordem de BTC/USDT (0,00001 BTC; mínimo de 5 USDT): lidos das regras públicas da Binance e podem mudar.

## Problemas no pedido, e o que proponho

1. **Custos contra o filtro de 15%.** Em BTC de 15 minutos, uma operação completa custa cerca de 0,25%.
   Para ser no máximo 15% do risco, o stop teria de estar a 1,67% do preço. Os stops da estratégia
   ficam em mediana a 0,31%. Resultado: zero operações. Esta é a principal decisão em aberto (abaixo).
2. **Em spot não se vende a descoberto.** As vendas do backtest são hipotéticas; com futuros haveria
   financiamento, que não está modelado.
3. **O acerto para empatar.** Com o alvo ajustado para 2:1 líquido, empata-se com 33,3% de acertos
   líquidos por construção; os saltos além do stop sobem esse número.
4. **"Day trading" sem saída por tempo.** Uma posição pode ficar aberta vários dias.
5. **Modo demonstração da plataforma (secção 9).** O YeStrading não tem preços ao vivo, e o mercado
   sintético foi desenhado sem vantagem: correr o bot nele não prova nada.

## Decisão em aberto

Para o bot chegar a operar é preciso mudar uma premissa. Cada opção é uma **estratégia nova**, a testar
do zero, e nenhuma tem resultado garantido:

| Opção                          | Efeito                            | Cuidado                                                                                                        |
| ------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Velas de 1h ou 4h              | Stops maiores, o custo pesa menos | Deixa de ser day trading puro e há menos sinais                                                                |
| Mercado com custos mais baixos | O filtro deixa passar mais        | Confirmar custos reais antes                                                                                   |
| Alargar o stop mínimo          | Cumpre o filtro                   | Muda a lógica do setup                                                                                         |
| Subir os 15%                   | Opera mais                        | No diagnóstico sem o filtro, 13 operações deram expectativa negativa (amostra demasiado pequena para concluir) |

## Teste de 1h (2026-12-07): também inconclusivo

Mesmos parâmetros, histórico completo desde agosto de 2017, amostra escolhida antes de ver resultados
(`docs/resultados-1h.md`).

|                           | Desenvolvimento     | Validação           |
| ------------------------- | ------------------- | ------------------- |
| Período                   | ago 2017 a fev 2024 | fev 2024 a dez 2026 |
| Sinais                    | 69                  | 51                  |
| Operações                 | 1 (perdeu)          | 1 (perdeu)          |
| Distância mediana do stop | 0,74%               | 0,65%               |

Os stops ficaram maiores do que em 15m (mediana 0,31%), mas longe dos 1,67% exigidos. E há um segundo
travão: sem o filtro de custo, 61 dos 69 sinais do desenvolvimento continuam rejeitados por haver uma
zona contrária antes do alvo.

**Recomendação:** não continuar a experimentar intervalos nestes dados. São cerca de 13 sinais por ano em
1h; em 4h seriam ainda menos (estimativa), muito aquém das 100 operações. Para o bot operar é preciso
rever as regras, o que é uma hipótese nova, a avaliar com dados que ainda ninguém viu (simulação ao
vivo). Até lá, o útil é o `analisar` e a skill, como verificação de critérios para treino.

## Simulação antes de qualquer conclusão

1. **Agora:** simulação local, `pnpm bot simular` (preços reais, ordens fictícias).
2. **Depois:** mínimo de 4 semanas **e** 30 operações. Com a configuração atual quase não haverá
   operações, por isso não vale a pena começar a contar antes de decidir o ponto acima.
3. **Relatório semanal:** compara `data/simulacao/diario.csv` com `docs/resultados.md`. A geração
   automática desse relatório ainda não existe.
4. **Ligação ao modo demonstração do YeStrading (proposta, não feita):** o bot abriria um pregão com um
   CSV importado, ligaria ao `/ws` local e enviaria `order.place` com bracket. Antes de enviar, confirmaria
   que o endereço é `127.0.0.1` e que o instrumento é um dos fictícios; na dúvida, não arranca.

## Se quiseres o bot sempre ligado (VPS)

Um VPS é um computador alugado, ligado 24 horas. Seria preciso: Linux, Node 22 ou superior, o código,
e um serviço que reinicie `pnpm bot simular` se falhar. Sem chaves de API: só usa dados públicos. Não
contratei nada nem criei contas.

## O que a simulação ao vivo não mede

O bot só olha para velas fechadas: a entrada é registada ao preço de abertura da vela seguinte quando
essa vela fecha. Isso testa os sinais e as regras, **não** a execução: o deslizamento real continua a ser
uma suposição.
