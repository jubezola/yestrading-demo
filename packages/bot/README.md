# Bot de simulação (price action)

Lê velas, procura o setup de pullback descrito em `docs/estrategia.md` e simula ordens fictícias.
**Não tem nenhum caminho para ordens reais, não usa chaves de API nem contas.**

Resultado atual: **inconclusivo** em BTC/USDT: 0 operações em 24 meses de 15m (`docs/resultados.md`) e 2 em 9 anos de 1h (`docs/resultados-1h.md`).

## Comandos (PowerShell)

```powershell
cd yestrading-demo
```

```powershell
pnpm install
```

```powershell
pnpm bot baixar
```

```powershell
pnpm bot backtest
```

```powershell
pnpm bot analisar
```

```powershell
pnpm bot simular
```

```powershell
pnpm bot estado
```

```powershell
pnpm bot parar
```

```powershell
pnpm bot levantar --confirmo
```

- `baixar --meses 24`: velas públicas de `data-api.binance.vision`.
- `backtest --csv ficheiro.csv`: usa o teu CSV (colunas `timestamp, open, high, low, close, volume`, ou exportado do TradingView, MetaTrader ou Profit).
- `backtest --validacao`: corre os últimos 30%. **Só uma vez**; já foi usada em 2026-12-07, em 15m e em 1h.
- `analisar`: lê a última vela fechada e diz o que está cumprido. Só leitura.
- `--intervalo 1h` (em qualquer comando): outro intervalo, com relatório (`docs/resultados-1h.md`), validação e simulação à parte.
- `simular --uma-vez`: um ciclo em vez de ficar a correr (para parar: `Ctrl+C`).

## Ficheiros

| Onde                  | O quê                                                     |
| --------------------- | --------------------------------------------------------- |
| `bot.config.json`     | todos os parâmetros                                       |
| `data/` (fora do git) | velas, diários (CSV e JSON) e estado da simulação         |
| `src/analysis/`       | padrões, pivôs, zonas, máquina de estados (funções puras) |
| `src/risk/`           | tamanho e paragens                                        |
| `src/exec/trader.ts`  | a corretora simulada, igual no backtest e ao vivo         |

A simulação guarda a configuração com que começou. Para aplicar uma configuração nova, apaga
`data/simulacao/` (perdes o histórico dessa simulação).

## Testes

```powershell
pnpm vitest run --project bot
```
