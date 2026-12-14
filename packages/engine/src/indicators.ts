/**
 * Indicadores técnicos. Funções puras sobre séries; posições sem valor definido são NaN.
 * Convenções: EMA semeada com a SMA do primeiro período; RSI e ATR com suavização de Wilder;
 * Bollinger com desvio-padrão populacional.
 */
export function sma(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0;
    if (i >= period) sum -= values[i - period] ?? 0;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i] ?? 0;
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = (values[i] ?? 0) * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: readonly number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(NaN);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const val = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  out[period] = val();
  for (let i = period + 1; i < closes.length; i++) {
    const d = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = val();
  }
  return out;
}

export interface Hlc {
  h: number;
  l: number;
  c: number;
}

export function trueRange(bars: readonly Hlc[]): number[] {
  return bars.map((b, i) => {
    const pc = i > 0 ? bars[i - 1]?.c : undefined;
    if (pc === undefined) return b.h - b.l;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
}

export function atr(bars: readonly Hlc[], period = 14): number[] {
  const tr = trueRange(bars);
  const out = new Array<number>(bars.length).fill(NaN);
  if (bars.length < period) return out;
  let prev = 0;
  for (let i = 0; i < period; i++) prev += tr[i] ?? 0;
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < bars.length; i++) {
    prev = (prev * (period - 1) + (tr[i] ?? 0)) / period;
    out[i] = prev;
  }
  return out;
}

export interface Macd {
  macd: number[];
  signal: number[];
  histogram: number[];
}

export function macd(closes: readonly number[], fast = 12, slow = 26, signalPeriod = 9): Macd {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] ?? NaN) - (s[i] ?? NaN));
  const firstValid = line.findIndex((x) => !Number.isNaN(x));
  const signal = new Array<number>(closes.length).fill(NaN);
  if (firstValid >= 0) {
    const sig = ema(line.slice(firstValid), signalPeriod);
    sig.forEach((v, i) => (signal[firstValid + i] = v));
  }
  return { macd: line, signal, histogram: line.map((m, i) => m - (signal[i] ?? NaN)) };
}

export interface Bands {
  middle: number[];
  upper: number[];
  lower: number[];
}

export function bollinger(closes: readonly number[], period = 20, mult = 2): Bands {
  const middle = sma(closes, period);
  const upper = new Array<number>(closes.length).fill(NaN);
  const lower = new Array<number>(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    const m = middle[i] ?? NaN;
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += ((closes[j] ?? 0) - m) ** 2;
    const sd = Math.sqrt(v / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { middle, upper, lower };
}

export interface Hlcv extends Hlc {
  v: number;
}

/** VWAP do dia com bandas de ±1 e ±2 desvios (desvio ponderado por volume do preço típico). */
export function vwap(bars: readonly Hlcv[]): {
  vwap: number[];
  upper1: number[];
  lower1: number[];
  upper2: number[];
  lower2: number[];
} {
  let pv = 0;
  let p2v = 0;
  let vol = 0;
  const res = {
    vwap: [] as number[],
    upper1: [] as number[],
    lower1: [] as number[],
    upper2: [] as number[],
    lower2: [] as number[],
  };
  for (const b of bars) {
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v;
    p2v += tp * tp * b.v;
    vol += b.v;
    const w = vol > 0 ? pv / vol : tp;
    const sd = vol > 0 ? Math.sqrt(Math.max(0, p2v / vol - w * w)) : 0;
    res.vwap.push(w);
    res.upper1.push(w + sd);
    res.lower1.push(w - sd);
    res.upper2.push(w + 2 * sd);
    res.lower2.push(w - 2 * sd);
  }
  return res;
}

/** Volume relativo: volume da barra ÷ média das `lookback` barras anteriores. */
export function relativeVolume(volumes: readonly number[], lookback = 20): number[] {
  return volumes.map((v, i) => {
    if (i < lookback) return NaN;
    let s = 0;
    for (let j = i - lookback; j < i; j++) s += volumes[j] ?? 0;
    return s > 0 ? v / (s / lookback) : NaN;
  });
}
