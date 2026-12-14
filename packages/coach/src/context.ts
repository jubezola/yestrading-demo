import {
  aggregateBars,
  atr,
  buildBars,
  ema,
  flattenStep,
  relativeVolume,
  stepToVenueTime,
  totalSteps,
  vwap,
  type Bar,
  type MarketDay,
} from '@yestrading/engine';
import { VENUES, ticksToPriceFor, type InstrumentSpec, type VenueId } from '@yestrading/shared';

export type Trend = 'alta' | 'baixa' | 'lateral';
export type TimeBucket = 'abertura' | 'manhã' | 'almoço' | 'tarde' | 'fechamento';

/** Horário de almoço (liquidez menor) por pregão, no fuso da bolsa. */
export const LUNCH_WINDOWS: Partial<Record<VenueId, [string, string]>> = {
  B3_STOCKS: ['12:00', '13:30'],
  B3_WIN: ['12:00', '13:30'],
  B3_WDO: ['12:00', '13:30'],
  CME_EQUITY: ['11:30', '13:30'],
  US_EQUITY: ['11:30', '13:30'],
  EURONEXT_LIS: ['12:00', '13:30'],
  CFD_EU: ['12:00', '13:30'],
};

const OPENING_MINUTES = 30;
const CLOSING_MINUTES = 30;
/** Inclinação da EMA (em ATR por 5 barras) abaixo da qual a tendência é lateral. */
const FLAT_SLOPE_ATR = 0.15;

export interface Level {
  name: string;
  price: number;
  /** Distância do preço atual ao nível, em ATR (positivo = nível acima). */
  distAtr: number | null;
}

/** Contexto de mercado num instante, só com dados disponíveis até ali (sem olhar o futuro). */
export interface MarketContext {
  step: number;
  time: string;
  price: number;
  /** ATR(14) de 1 min, em pontos (null nos primeiros 14 min). */
  atr: number | null;
  ema9: number | null;
  ema21: number | null;
  /** Inclinação da EMA 21 nos últimos 5 min, em ATR. */
  emaSlopeAtr: number | null;
  trend: Trend;
  /** Tendência no 5 min (EMA 21 do 5 min). */
  higherTfTrend: Trend;
  /** Estrutura das últimas barras de 5 min. */
  structure: 'topos e fundos ascendentes' | 'topos e fundos descendentes' | 'mista';
  vwap: number;
  vwapDistAtr: number | null;
  aboveVwap: boolean;
  /** Volume relativo da última barra de 1 min fechada (média das 20 anteriores). */
  relVolume: number | null;
  /** Amplitude da última barra de 1 min fechada, em ATR (expansão > 2). */
  lastBarRangeAtr: number | null;
  timeBucket: TimeBucket;
  minutesFromOpen: number;
  minutesToFlatten: number;
  dayHigh: number;
  dayLow: number;
  levels: Level[];
  nextEvent: { name: string; time: string; minutes: number } | null;
  lastEvent: { name: string; time: string; minutes: number } | null;
}

const hhmm = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const at = <T>(xs: readonly T[], i: number): T | undefined => xs[i < 0 ? xs.length + i : i];
const finite = (x: number | undefined): number | null =>
  x === undefined || !Number.isFinite(x) ? null : x;
const round = (x: number, d = 2) => Number(x.toFixed(d));

function trendOf(
  closes: readonly number[],
  atrTicks: number | null,
): {
  trend: Trend;
  slope: number | null;
} {
  const e = ema(closes, 21);
  const now = finite(at(e, -1));
  const before = finite(at(e, -6));
  if (now === null || before === null || !atrTicks) return { trend: 'lateral', slope: null };
  const slope = (now - before) / atrTicks;
  const last = at(closes, -1) ?? now;
  if (slope > FLAT_SLOPE_ATR && last > now) return { trend: 'alta', slope };
  if (slope < -FLAT_SLOPE_ATR && last < now) return { trend: 'baixa', slope };
  return { trend: 'lateral', slope };
}

function structureOf(bars: readonly Bar[]): MarketContext['structure'] {
  const last = bars.slice(-4);
  if (last.length < 4) return 'mista';
  let up = 0;
  let down = 0;
  for (let i = 1; i < last.length; i++) {
    const a = last[i - 1]!;
    const b = last[i]!;
    if (b.h > a.h && b.l > a.l) up++;
    if (b.h < a.h && b.l < a.l) down++;
  }
  if (up >= 2 && down === 0) return 'topos e fundos ascendentes';
  if (down >= 2 && up === 0) return 'topos e fundos descendentes';
  return 'mista';
}

export function timeBucketOf(
  venueId: VenueId,
  step: number,
  totalSteps: number,
  flatten: number,
): TimeBucket {
  const venue = VENUES[venueId];
  const fromOpen = step / 60;
  const end = Math.min(totalSteps, flatten || totalSteps);
  if (fromOpen < OPENING_MINUTES) return 'abertura';
  if ((end - step) / 60 <= CLOSING_MINUTES) return 'fechamento';
  const lunch = LUNCH_WINDOWS[venueId];
  const t = hhmm(venue.open) + fromOpen;
  if (lunch && t >= hhmm(lunch[0]) && t < hhmm(lunch[1])) return 'almoço';
  return t < (lunch ? hhmm(lunch[0]) : hhmm(venue.open) + 180) ? 'manhã' : 'tarde';
}

/** Contexto de mercado no passo `step` (segundos desde a abertura). */
export function marketContextAt(day: MarketDay, spec: InstrumentSpec, step: number): MarketContext {
  const venue = VENUES[spec.venue];
  const s = Math.max(0, Math.min(step, day.totalSteps - 1));
  const px = (ticks: number) => ticksToPriceFor(Math.round(ticks), spec);
  const pts = (ticks: number) => round(ticks * spec.tickSize, spec.priceDecimals + 2);

  const bars1 = buildBars(day, 60, s);
  const closed = bars1.length > 1 ? bars1.slice(0, -1) : bars1;
  const closes = bars1.map((b) => b.c);
  const atrSeries = atr(bars1, 14);
  const atrTicks = finite(at(atrSeries, -1));
  const tr = trendOf(closes, atrTicks);
  const bars5 = aggregateBars(bars1, 5, 60);
  const htf = trendOf(
    bars5.map((b) => b.c),
    atrTicks ? atrTicks * Math.sqrt(5) : null,
  );
  const vw = at(vwap(bars1).vwap, -1) ?? closes[0] ?? day.last[0]!;
  const last = day.last[s]!;
  // volume relativo da última barra fechada (a barra em formação ainda tem poucos segundos)
  const rv = finite(at(relativeVolume(closed.map((b) => b.v)), -1));
  const lastClosed = at(closed, -1);
  const flatten = flattenStep(venue);

  let dayHigh = -Infinity;
  let dayLow = Infinity;
  for (let i = 0; i <= s; i++) {
    const p = day.last[i]!;
    if (p > dayHigh) dayHigh = p;
    if (p < dayLow) dayLow = p;
  }
  const distAtr = (lvl: number) => (atrTicks ? round((lvl - last) / atrTicks) : null);
  const levels: Level[] = [
    { name: 'Fechamento anterior', ticks: day.prevClose },
    { name: 'Máxima anterior', ticks: day.prevHigh },
    { name: 'Mínima anterior', ticks: day.prevLow },
    { name: 'Máxima do dia', ticks: dayHigh },
    { name: 'Mínima do dia', ticks: dayLow },
  ].map((l) => ({ name: l.name, price: px(l.ticks), distAtr: distAtr(l.ticks) }));

  const future = day.calendar.find((e) => e.step >= s);
  const past = [...day.calendar].reverse().find((e) => e.step < s);
  const e9 = finite(at(ema(closes, 9), -1));
  const e21 = finite(at(ema(closes, 21), -1));

  return {
    step: s,
    time: stepToVenueTime(venue, s).slice(0, 5),
    price: px(last),
    atr: atrTicks === null ? null : pts(atrTicks),
    ema9: e9 === null ? null : px(e9),
    ema21: e21 === null ? null : px(e21),
    emaSlopeAtr: tr.slope === null ? null : round(tr.slope),
    trend: tr.trend,
    higherTfTrend: htf.trend,
    structure: structureOf(bars5),
    vwap: px(vw),
    vwapDistAtr: atrTicks ? round((last - vw) / atrTicks) : null,
    aboveVwap: last >= vw,
    relVolume: rv === null ? null : round(rv),
    lastBarRangeAtr:
      lastClosed && atrTicks ? round((lastClosed.h - lastClosed.l) / atrTicks) : null,
    timeBucket: timeBucketOf(spec.venue, s, totalSteps(venue), flatten),
    minutesFromOpen: Math.floor(s / 60),
    minutesToFlatten: Math.max(0, Math.floor(((flatten || day.totalSteps) - s) / 60)),
    dayHigh: px(dayHigh),
    dayLow: px(dayLow),
    levels,
    nextEvent: future
      ? { name: future.name, time: future.time, minutes: Math.round((future.step - s) / 60) }
      : null,
    lastEvent: past
      ? { name: past.name, time: past.time, minutes: Math.round((s - past.step) / 60) }
      : null,
  };
}
