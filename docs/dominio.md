# Conhecimento de domínio

> Pesquisa de novembro de 2026. Usada no motor, no coach e no currículo. Revisar periodicamente: regras da B3, ESMA e fiscais mudam.

**Evidência**

- **Brasil** (Chague, De-Losso & Giovannetti, FGV/CVM):
  - Dos que fizeram day trade de mini-índice por mais de 300 dias, 97% perderam dinheiro e só 1,1% ganhou mais que um salário mínimo.
  - Não há evidência de aprendizado.
  - No mini-dólar, 98,2% perderam (CVM, Caderno 15).
- **Brasil 2020–2023** (FGV, 2025):
  - ~968 mil pessoas fizeram day trade de futuros.
  - Perda bruta de R$9,9 bi, ≈R$10,2 mil por pessoa.
  - Resultado agregado negativo em ~96% dos dias.
- **Taiwan** (Barber, Lee, Liu & Odean): menos de 1% dos day traders lucra de forma previsível após custos, e mais de 75% desistem em 2 anos.
- **UE:** 74–89% das contas de CFD de varejo perdem (ESMA).
- **Opções 0DTE nos EUA:** o varejo perdeu em média ~US$350 mil por dia depois dos vencimentos diários, e mais de 60% das perdas vieram de custos.
- **Mesas proprietárias** (Topstep, 2025):
  - 16,8% das avaliações foram aprovadas.
  - 33,3% dos financiados receberam algum pagamento.
  - Menos de 1% foi para conta real.
- **O que a minoria lucrativa faz:** vantagem específica e testada em poucos setups, instrumentos líquidos nos horários ativos, custos controlados, risco pequeno e constante, disciplina e diário.

**Fórmulas**

- **Tamanho da posição** = (capital × risco%) ÷ risco por unidade.
  - R$20.000 com 1% de risco = R$200 por trade.
  - WIN com stop de 300 pts × R$0,20 = R$60 por contrato → 3 contratos.
  - WDO com stop de 10 pts × R$10 = R$100 por contrato → 2 contratos.
  - Ação com €10.000 e 1% = €100; entrada a €50,00 e stop a €48,50 → 66 ações.
- **Expectativa** = acerto × ganho médio − erro × perda média. Ex.: 0,40 × 2R − 0,60 × 1R = +0,2R.
- **Profit factor** = lucros brutos ÷ perdas brutas.
- **Acerto de equilíbrio** = 1 ÷ (1 + R:R): 50% (1:1), 33% (2:1), 25% (3:1), 9% (10:1).
- **Recuperação de drawdown:** −10% → +11,1%; −20% → +25%; −30% → +42,9%; −50% → +100%; −75% → +300%.
- **10 perdas seguidas:** com 1% de risco ≈ −9,6%; com 5% ≈ −40%.
- **Trades para t≈2** = (2 × desvio ÷ expectativa)². Ex.: 0,1R com desvio de 1,2R → ~576 trades; 0,2R → ~144.
- **Erosão por custos (WIN):** um scalper com alvo e stop de 50 pts e 55% de acerto ganha +R$1,00 por trade no bruto. Custos de ~R$2,50 por ida e volta (12,5 pts) levam o resultado a −R$1,50 no líquido.

**Setups (regras)**

- **ORB de 5 min** (Zarattini & Aziz):
  - Regra: direção do 1º candle de 5 min; entrada na abertura do 2º; stop no outro extremo do 1º; alvo de 10R ou saída no fechamento.
  - Em ações, só funcionou nos "Stocks in Play" (volume relativo ≥100%). Sem esse filtro, rendeu ~3,2% ao ano.
  - Acerto de só 17–24%: a vantagem vem dos grandes ganhos.
  - Backtest não é resultado real.
- **Gap-and-go:**
  - Condição: gap com catalisador e volume relativo alto.
  - Entrada: rompimento da máxima do pré-mercado ou da 1ª máxima do dia.
  - Stop: abaixo da faixa de abertura ou da VWAP.
  - Alvo: 2R ou trailing.
- **Pullback/bandeira:**
  - Condição: impulso forte e recuo raso, com volume menor, até a EMA 9/20 ou a VWAP.
  - Entrada: rompimento da máxima do recuo.
  - Stop: abaixo da mínima do recuo.
- **VWAP:**
  - Em tendência, comprar o 1º recuo à VWAP que segura.
  - Em dia lateral, as extensões tendem a voltar à VWAP.
  - Falha em dia de tendência que rompe a VWAP.
- **Momentum intradiário** (Gao, Han, Li & Zhou): o retorno da 1ª meia hora prevê o da última. O efeito é pequeno (R² ~1,6%) e mais forte em dias voláteis ou de notícia.
- **Notícias:** spreads alargam e o slippage dispara. Inadequado para iniciantes.

**Regras e limites**

- **ESMA (CFD de varejo):**
  - Alavancagem: 30:1 FX major; 20:1 FX não-major, ouro e índices principais; 10:1 commodities e índices menores; 5:1 ações; 2:1 cripto.
  - Close-out a 50% da margem e proteção de saldo negativo.
- **Limites pessoais:** perda diária de 2–3R ou 2%; semanal de 5%; parar após 3 perdas seguidas; mensal de −10% → volta ao simulador.
- **Vieses:** aversão à perda, efeito disposição, excesso de confiança, revenge trading, FOMO, falácia do apostador e viés de recência.
- **Sinais de jogo problemático:** perseguir perdas, esconder perdas, pedir emprestado para operar, operar para regular o humor. Num estudo australiano, 7,6% dos day traders cumpriam critérios de jogo problemático, contra 1,4% dos não traders.
