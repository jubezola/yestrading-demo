import type { BotConfig } from './config';
import {
  MIN_TRADES,
  runBacktest,
  sensitivityVariants,
  verdict,
  type BacktestResult,
  type Metrics,
  type Summary,
} from './backtest';
import type { Candle } from './analysis/candles';

const n = (x: number | null, d = 2) =>
  x === null || !Number.isFinite(x)
    ? '—'
    : x.toLocaleString('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d });
const p = (x: number | null, d = 1) => (x === null ? '—' : `${n(x * 100, d)}%`);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

const table = (head: string[], rows: (string | number)[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');

function sideRow(label: string, s: Summary) {
  return [label, s.trades, p(s.winRate), n(s.expectancyR, 3), n(s.profitFactor), n(s.netPnl)];
}

function metricsBlock(r: BacktestResult, config: BotConfig): string {
  const m: Metrics = r.metrics;
  const ci = m.expectancyCi ? `${n(m.expectancyCi[0], 3)} a ${n(m.expectancyCi[1], 3)}` : '—';
  const parts = [
    `Período: ${day(r.start)} a ${day(r.end)} (${r.candles} velas de ${config.market.interval}).`,
    `**Veredito: ${verdict(m)}.**`,
    table(
      ['Métrica', 'Valor'],
      [
        ['Operações', m.trades],
        ['Acertos', p(m.winRate)],
        ['Acerto necessário para empatar (observado)', p(m.breakevenWinRate)],
        ['Ganho médio', n(m.avgWin)],
        ['Perda média', n(m.avgLoss)],
        ['Expectativa por operação (R)', n(m.expectancyR, 3)],
        ['Intervalo de 95% da expectativa (R)', ci],
        ['Fator de lucro', n(m.profitFactor)],
        [
          `Resultado líquido (capital inicial ${n(config.capital, 0)})`,
          `${n(m.netPnl)} (${p(m.netPct)})`,
        ],
        ['Queda máxima (operações fechadas)', p(m.maxDrawdownPct)],
        ['Maior sequência de perdas', m.longestLosingStreak],
        ['Duração média de uma operação (horas)', n(m.avgHoldHours, 1)],
        ['Sinais (aceites e rejeitados)', m.signals],
        [
          'Distância do stop nos sinais (mediana / máxima)',
          m.stopDistance ? `${p(m.stopDistance.median, 2)} / ${p(m.stopDistance.max, 2)}` : '—',
        ],
        ['Paragem total (queda de 10%)', m.totalHaltAt ? `sim, em ${day(m.totalHaltAt)}` : 'não'],
      ],
    ),
    'Comparação:',
    table(
      ['Alternativa', 'Resultado líquido', 'Queda máxima'],
      [
        ['Este bot', p(m.netPct), p(m.maxDrawdownPct)],
        ['Não operar', p(0), p(0)],
        ['Comprar e manter', p(r.hold.netPct), p(r.hold.maxDrawdownPct)],
      ],
    ),
    'Compras e vendas em separado:',
    table(
      ['Lado', 'Operações', 'Acertos', 'Expectativa (R)', 'Fator de lucro', 'Líquido'],
      [sideRow('Compra', m.long), sideRow('Venda', m.short)],
    ),
  ];
  const rejections = Object.entries(m.rejections).sort((a, b) => b[1] - a[1]);
  if (rejections.length)
    parts.push('Porque os sinais foram rejeitados:', table(['Motivo', 'Vezes'], rejections));
  const exits = Object.entries(m.exits);
  if (exits.length) parts.push('Como as operações fecharam:', table(['Saída', 'Vezes'], exits));
  parts.push(
    'Resultado por mês:',
    table(
      ['Mês', 'Operações', 'Líquido'],
      m.months.map((x) => [x.month, x.trades, n(x.pnl)]),
    ),
  );
  return parts.join('\n\n');
}

function shortRow(label: string, r: BacktestResult) {
  const m = r.metrics;
  return [label, m.trades, p(m.winRate), n(m.expectancyR, 3), p(m.netPct), p(m.maxDrawdownPct)];
}

const SHORT_HEAD = ['Variação', 'Operações', 'Acertos', 'Expectativa (R)', 'Líquido', 'Queda máx.'];

/** Corridas que NÃO são a estratégia: servem para perceber de onde vem o resultado. */
function diagnostics(candles: readonly Candle[], config: BotConfig, to: number): string {
  const free = { feePct: 0, spreadPct: 0, slippagePct: 0 };
  const noHalt = { ...config.risk, maxDrawdownPct: 1 };
  const loose = { ...config.strategy, maxCostRiskPct: 1000 };
  const runs: [string, BotConfig][] = [
    [
      'Sem custos e sem paragem total',
      { ...config, risk: noHalt, market: { ...config.market, ...free } },
    ],
    [
      'Com custos, sem o filtro dos 15% e sem paragem total',
      { ...config, risk: noHalt, strategy: loose },
    ],
  ];
  const results = runs.map(([label, c]) => [label, runBacktest(candles, c, 0, to)] as const);
  const blocked = results.map(
    ([label, r]) =>
      `- ${label}: ${r.metrics.rejections['há uma zona contrária antes do alvo'] ?? 0} sinais rejeitados por haver uma zona contrária antes do alvo.`,
  );
  const grid = table(
    SHORT_HEAD,
    results.map(([label, r]) => shortRow(label, r)),
  );
  return [grid, blocked.join('\n')].join('\n\n');
}

export function developmentSection(
  candles: readonly Candle[],
  config: BotConfig,
  to: number,
): { markdown: string; result: BacktestResult } {
  const result = runBacktest(candles, config, 0, to);
  const sensitivity = sensitivityVariants(config).map((v) =>
    shortRow(v.label, runBacktest(candles, v.config, 0, to)),
  );
  const markdown = [
    '## Desenvolvimento (primeiros 70%)',
    metricsBlock(result, config),
    '### Sensibilidade (um parâmetro de cada vez, ±20%)',
    table(SHORT_HEAD, [shortRow('base', result), ...sensitivity]),
    '### Diagnóstico (não é a estratégia)',
    diagnostics(candles, config, to),
  ].join('\n\n');
  return { markdown, result };
}

export function validationSection(
  candles: readonly Candle[],
  config: BotConfig,
  from: number,
  runAt: string,
  repeated: boolean,
): { markdown: string; result: BacktestResult } {
  const result = runBacktest(candles, config, from);
  const note = repeated
    ? `**ATENÇÃO: a validação foi corrida mais de uma vez (última: ${runAt}). Já não é um teste independente.**`
    : `Corrida uma única vez, em ${runAt}.`;
  return {
    markdown: ['## Validação (últimos 30%)', note, metricsBlock(result, config)].join('\n\n'),
    result,
  };
}

/** Custos assumidos e o efeito deles, com números do próprio config. */
export function costNote(config: BotConfig): string {
  const m = config.market;
  const round = 2 * m.feePct + m.spreadPct + 2 * m.slippagePct;
  const minStop = round / config.strategy.maxCostRiskPct;
  return [
    '## Custos assumidos',
    table(
      ['Custo', 'Valor', 'Origem'],
      [
        [
          'Comissão por lado',
          p(m.feePct, 3),
          'tabela de comissões spot da Binance, escalão normal',
        ],
        ['Spread total', p(m.spreadPct, 3), 'suposição, POR CONFIRMAR'],
        ['Deslizamento por lado', p(m.slippagePct, 3), 'suposição, POR CONFIRMAR'],
      ],
    ),
    `Uma operação completa custa cerca de ${p(round, 2)} do valor negociado. Para esse custo não passar de ${p(config.strategy.maxCostRiskPct, 0)} do risco, o stop tem de estar a pelo menos **${p(minStop, 2)}** do preço de entrada.`,
  ].join('\n\n');
}

/** Curva de capital em SVG (uma linha por corrida), sem dependências. */
export function equitySvg(
  capital: number,
  series: { label: string; result: BacktestResult }[],
): string {
  const W = 800;
  const H = 300;
  const points = series.map((s) => [capital, ...s.result.trader.trades.map((t) => t.equity)]);
  const all = points.flat();
  const lo = Math.min(...all) * 0.995;
  const hi = Math.max(...all) * 1.005;
  const y = (v: number) => H - 30 - ((v - lo) / (hi - lo || 1)) * (H - 60);
  const width = (W - 80) / series.length;
  const lines = points.map((pts, k) => {
    const x = (i: number) => 60 + k * width + (i / Math.max(1, pts.length - 1)) * (width - 10);
    const path = pts.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    return `<polyline points="${path}" fill="none" stroke="#2a6fdb" stroke-width="1.5"/>
<text x="${60 + k * width}" y="18">${series[k]!.label}: ${pts.length - 1} operações</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="sans-serif" font-size="12">
<rect width="${W}" height="${H}" fill="#fff"/>
<line x1="60" x2="${W - 20}" y1="${y(capital)}" y2="${y(capital)}" stroke="#999" stroke-dasharray="4"/>
<text x="5" y="${y(capital) + 4}">${capital}</text>
<text x="5" y="${y(hi) + 4}">${hi.toFixed(0)}</text>
<text x="5" y="${y(lo) + 4}">${lo.toFixed(0)}</text>
${lines.join('\n')}
</svg>
`;
}

/** A leitura em palavras simples, no topo do relatório. */
export function summaryNote(dev: BacktestResult, config: BotConfig): string {
  const m = dev.metrics;
  const c = config.market;
  const minStop = (2 * c.feePct + c.spreadPct + 2 * c.slippagePct) / config.strategy.maxCostRiskPct;
  const out = [
    '## Veredito',
    `**${verdict(m)}** no desenvolvimento. A validação está mais abaixo.`,
  ];
  if (m.trades < MIN_TRADES)
    out.push(
      'Estes dados não mostram se a estratégia ganha ou perde. Não há base para a usar com dinheiro.',
    );
  if (m.trades === 0 && m.stopDistance && m.stopDistance.max < minStop)
    out.push(
      `O bot não chegou a operar: o maior stop pedido pela estratégia ficou a ${p(m.stopDistance.max, 2)} do preço e o filtro de custo exige pelo menos ${p(minStop, 2)}. Um resultado de 0% é não ter operado, não é ter batido o "comprar e manter".`,
    );
  out.push(
    'As tabelas de diagnóstico, no fim do desenvolvimento, servem só para perceber a causa. Têm poucas operações e não provam vantagem nenhuma.',
  );
  return out.join('\n\n');
}
