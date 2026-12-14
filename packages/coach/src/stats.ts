/**
 * Estatística de desempenho em R. Funções puras.
 * "Fatos primeiro": o coach só cita números calculados por esta camada.
 */
export function mean(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** Desvio-padrão amostral (n − 1). */
export function stdev(xs: readonly number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Expectativa = acerto × ganho médio − erro × perda média (perda média em valor positivo). */
export function expectancyFromRates(winRate: number, avgWin: number, avgLoss: number): number {
  return winRate * avgWin - (1 - winRate) * avgLoss;
}

/** Profit factor = lucros brutos ÷ perdas brutas. */
export function profitFactor(results: readonly number[]): number {
  const gains = results.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const losses = -results.filter((r) => r < 0).reduce((s, r) => s + r, 0);
  if (losses === 0) return gains > 0 ? Infinity : NaN;
  return gains / losses;
}

/** Acerto de equilíbrio = 1 ÷ (1 + R:R). */
export function breakEvenWinRate(rewardToRisk: number): number {
  return 1 / (1 + rewardToRisk);
}

/** Ganho necessário para recuperar um drawdown (−0,10 => +0,111…). */
export function drawdownRecovery(drawdown: number): number {
  if (!(drawdown < 0 && drawdown > -1)) throw new RangeError('drawdown deve estar em (−1, 0)');
  return 1 / (1 + drawdown) - 1;
}

/** Resultado composto de N perdas seguidas arriscando a fração `risk` do capital em cada uma. */
export function consecutiveLossesDrawdown(n: number, risk: number): number {
  return (1 - risk) ** n - 1;
}

/** t = média_R ÷ desvio_R × √n. */
export function tStatistic(rs: readonly number[]): number {
  return (mean(rs) / stdev(rs)) * Math.sqrt(rs.length);
}

/** Trades necessários para t ≈ 2: (2 × desvio ÷ média)², arredondado para cima. */
export function tradesNeededForT2(meanR: number, sdR: number): number {
  if (meanR === 0) return Infinity;
  // arredonda antes do ceil para que 576.0000000001 não vire 577
  return Math.ceil(Number((((2 * sdR) / meanR) ** 2).toFixed(9)));
}

export type SignificanceLabel = 'insufficient' | 'positive' | 'negative';

export interface Significance {
  n: number;
  meanR: number;
  sdR: number;
  t: number;
  tradesNeeded: number;
  /** 'insufficient' = "ainda não dá para saber" (|t| < 2 ou menos de MIN_SAMPLE trades). */
  label: SignificanceLabel;
}

/**
 * Abaixo disto o t não é confiável (a distribuição de R tem caudas gordas e o desvio estimado
 * com poucos trades engana): o rótulo fica "ainda não dá para saber" mesmo com |t| ≥ 2.
 */
export const MIN_SAMPLE = 30;

export function significance(rs: readonly number[]): Significance {
  const n = rs.length;
  const meanR = mean(rs);
  const sdR = stdev(rs);
  const ok = n >= 2 && sdR > 0;
  const t = ok ? tStatistic(rs) : NaN;
  const tradesNeeded = ok ? Math.max(MIN_SAMPLE, tradesNeededForT2(meanR, sdR)) : Infinity;
  const label: SignificanceLabel =
    n < MIN_SAMPLE || !(Math.abs(t) >= 2) ? 'insufficient' : t > 0 ? 'positive' : 'negative';
  return { n, meanR, sdR, t, tradesNeeded, label };
}
