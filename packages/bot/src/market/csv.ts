import { parseOhlcvCsv } from '@yestrading/engine';
import type { Candle } from '../analysis/candles';

export interface CandleSet {
  candles: Candle[];
  /** Quantos saltos no tempo há entre velas seguidas. */
  gaps: number;
}

/** Confere ordem, duplicados, coerência do OHLC e intervalo. Buracos são contados, não corrigidos. */
export function validateCandles(candles: readonly Candle[], intervalMs: number): number {
  let gaps = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const where = new Date(c.t).toISOString();
    if (![c.o, c.h, c.l, c.c].every((x) => Number.isFinite(x) && x > 0))
      throw new Error(`Preço inválido na vela ${where}.`);
    if (c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c))
      throw new Error(`Máxima ou mínima incoerente na vela ${where}.`);
    const prev = candles[i - 1];
    if (!prev) continue;
    if (c.t <= prev.t) throw new Error(`Velas fora de ordem ou duplicadas em ${where}.`);
    const step = c.t - prev.t;
    if (step < intervalMs || step % intervalMs !== 0)
      throw new Error(`Intervalo errado em ${where}: esperado ${intervalMs / 60_000} min.`);
    if (step !== intervalMs) gaps++;
  }
  return gaps;
}

/** Lê o formato do bot e os exportados que o YeStrading já entende (TradingView, MetaTrader, Profit). */
export function parseCandles(text: string, intervalMs: number, timeZone = 'UTC'): CandleSet {
  const parsed = parseOhlcvCsv(text, timeZone);
  if (parsed.errors.length) throw new Error(parsed.errors.slice(0, 5).join(' '));
  const duplicated = parsed.warnings.find((w) => w.includes('duplicada'));
  if (duplicated) throw new Error(`Dados com ${duplicated}`);
  const candles = parsed.bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
  return { candles, gaps: validateCandles(candles, intervalMs) };
}

export function toCsv(candles: readonly Candle[]): string {
  const rows = candles.map(
    (c) => `${new Date(c.t).toISOString()},${c.o},${c.h},${c.l},${c.c},${c.v}`,
  );
  return `timestamp,open,high,low,close,volume\n${rows.join('\n')}\n`;
}
