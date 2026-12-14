import type { MarketDay } from './generator';

/** Barra OHLCV em ticks. `t` é o passo inicial da barra. */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Barras de `tfSeconds` cobrindo os passos [0, upToStep]. A última pode estar incompleta. */
export function buildBars(day: MarketDay, tfSeconds: number, upToStep: number): Bar[] {
  const bars: Bar[] = [];
  const end = Math.min(upToStep, day.totalSteps - 1);
  for (let start = 0; start <= end; start += tfSeconds) {
    bars.push(barAt(day, tfSeconds, start, end));
  }
  return bars;
}

/** Uma barra começando em `start`, usando dados até `upToStep`. */
export function barAt(day: MarketDay, tfSeconds: number, start: number, upToStep: number): Bar {
  const stop = Math.min(start + tfSeconds - 1, upToStep, day.totalSteps - 1);
  const o = day.last[start] ?? 0;
  let h = o;
  let l = o;
  let v = 0;
  for (let s = start; s <= stop; s++) {
    const p = day.last[s] ?? o;
    if (p > h) h = p;
    if (p < l) l = p;
    v += day.volume[s] ?? 0;
  }
  return { t: start, o, h, l, c: day.last[stop] ?? o, v };
}

/** Agrega barras menores em maiores (ex.: 1m → 5m). Barras de entrada em ordem e alinhadas. */
export function aggregateBars(bars: readonly Bar[], factor: number, baseSeconds: number): Bar[] {
  const out: Bar[] = [];
  const span = factor * baseSeconds;
  for (const b of bars) {
    const t = Math.floor(b.t / span) * span;
    const cur = out[out.length - 1];
    if (cur && cur.t === t) {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
    } else {
      out.push({ ...b, t });
    }
  }
  return out;
}
