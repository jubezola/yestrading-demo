import {
  priceToTicksStrict,
  zonedDate,
  zonedTimeToEpoch,
  type InstrumentSpec,
  type VenueSpec,
} from '@yestrading/shared';
import { createRng, type Rng } from '../rng';
import type { Bar } from './bars';
import type { MarketDay } from './generator';
import type { CsvBar } from './replay';
import { sessionMinutes } from './session-time';

/** Tempos gráficos do stack, do maior (contexto) ao menor (gatilho). */
export const STACK_TFS = ['1D', '4H', '15m', '5m'] as const;
export type StackTf = (typeof STACK_TFS)[number];
/** Tempos do gráfico: o stack mais o 1 min (leitura fina do fluxo). */
export type ChartTf = StackTf | '1m';

/**
 * Duração nominal de uma vela, em segundos. A vela diária cobre o pregão inteiro: com âncora
 * na abertura e 24 h de largura, todo o pregão cai num balde só.
 */
export const TF_SECONDS: Record<ChartTf, number> = {
  '1D': 86_400,
  '4H': 14_400,
  '15m': 900,
  '5m': 300,
  '1m': 60,
};

/**
 * Quantas velas de pregões anteriores entram em cada tempo gráfico: o bastante para a EMA 21 e a
 * inclinação dela (27 velas) logo na abertura, sem pesar no snapshot (≈ 600 barras no total).
 */
export const HISTORY_BARS: Record<StackTf, number> = {
  '1D': 120,
  '4H': 120,
  '15m': 120,
  '5m': 240,
};

/**
 * Barras de pregões anteriores por tempo gráfico. Em cada barra, `t` é a abertura em segundos UTC
 * e os preços estão em ticks. Do mais antigo ao mais recente; o pregão atual não entra.
 */
export interface MarketHistory {
  /** Sintético (derivado da seed) ou dias reais do dataset importado. */
  source: 'synthetic' | 'replay';
  bars: Record<StackTf, Bar[]>;
}

/** Abertura do pregão de `date` (YYYY-MM-DD), em segundos UTC. */
export function sessionOpenSec(venue: VenueSpec, date: string): number {
  return Math.round(zonedTimeToEpoch(date, venue.open, venue.timeZone) / 1000);
}

/** Os `n` pregões anteriores a `date`, do mais antigo ao mais recente (sem fins de semana; cripto todo dia). */
export function previousSessionDates(venue: VenueSpec, date: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(`${date}T12:00:00Z`);
  const everyDay = venue.id === 'CFD_CRYPTO';
  while (out.length < n) {
    d.setUTCDate(d.getUTCDate() - 1);
    const wd = d.getUTCDay();
    if (!everyDay && (wd === 0 || wd === 6)) continue;
    out.push(d.toISOString().slice(0, 10));
  }
  return out.reverse();
}

/**
 * Agrega barras (tempo em segundos UTC) em velas de `tfSec`, contadas a partir de `anchorSec`
 * (a abertura do pregão: o 4H da B3 vai 09:00–13:00, 13:00–17:00, 17:00–fechamento).
 * Barras de entrada em ordem; a última vela pode estar incompleta.
 */
export function bucketBars(bars: readonly Bar[], tfSec: number, anchorSec: number): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const t = anchorSec + Math.floor((b.t - anchorSec) / tfSec) * tfSec;
    const cur = out[out.length - 1];
    if (cur && cur.t === t) {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v += b.v;
    } else out.push({ ...b, t });
  }
  return out;
}

/** Série de um tempo gráfico: histórico + velas do pregão atual (barras de 1 min em segundos UTC). */
export function timeframeSeries(
  history: MarketHistory | null,
  tf: ChartTf,
  todayMinuteBars: readonly Bar[],
  openSec: number,
): Bar[] {
  if (tf === '1m') return todayMinuteBars.map((b) => ({ ...b }));
  const today = bucketBars(todayMinuteBars, TF_SECONDS[tf], openSec);
  const past = history?.bars[tf] ?? [];
  // o histórico termina antes da abertura; se algo se sobrepuser, o pregão atual vence
  const before = past.filter((b) => b.t < openSec).map((b) => ({ ...b }));
  return [...before, ...today];
}

/**
 * Caminho de `n` pontos que abre em `o`, fecha em `c` e toca exatamente `h` e `l`, com a mesma
 * escala de ruído nos dois lados (sem trechos achatados): entre várias pontes brownianas de o a c,
 * fica a que, escalada para tocar um extremo, chega mais perto do outro; o ponto mais próximo do
 * outro extremo é levado até ele.
 */
export function dayPath(o: number, h: number, l: number, c: number, n: number, rng: Rng): number[] {
  if (n <= 1) return [c];
  const last = n - 1;
  const lin = (i: number) => o + ((c - o) * i) / last;
  let best: { noise: number[]; s: number; score: number } | null = null;
  for (let k = 0; k < 40; k++) {
    const w = [0];
    for (let i = 1; i < n; i++) w.push(w[i - 1]! + rng.normal());
    const noise = w.map((x, i) => x - (i / last) * w[last]!);
    // maior escala que mantém o caminho abaixo de h (e acima de l): fórmula fechada
    let up = Infinity;
    let down = Infinity;
    for (let i = 1; i < last; i++) {
      const z = noise[i]!;
      if (z > 0) up = Math.min(up, (h - lin(i)) / z);
      else if (z < 0) down = Math.min(down, (lin(i) - l) / -z);
    }
    if (!Number.isFinite(up) || !Number.isFinite(down) || up <= 0 || down <= 0) continue;
    const score = Math.abs(Math.log(up / down));
    if (!best || score < best.score) best = { noise, s: Math.min(up, down), score };
    if (score < 0.03) break;
  }
  const out = best
    ? best.noise.map((z, i) => Math.min(h, Math.max(l, Math.round(lin(i) + best.s * z))))
    : Array.from({ length: n }, (_, i) => Math.round(lin(i)));
  out[0] = o;
  out[last] = c;
  if (last > 2) {
    // leva o ponto mais alto até h e o mais baixo até l (um deles já está lá)
    let iH = 1;
    let iL = 1;
    for (let i = 1; i < last; i++) {
      if (out[i]! > out[iH]!) iH = i;
      if (out[i]! < out[iL]!) iL = i;
    }
    if (iH === iL) iL = iH === 1 ? 2 : 1;
    out[iH] = Math.max(out[iH]!, h);
    out[iL] = Math.min(out[iL]!, l);
  }
  return out;
}

/** Velas de `tf` de um pregão, a partir de barras de 1 min dele. */
function sessionTf(minuteBars: readonly Bar[], tf: StackTf, openSec: number): Bar[] {
  return bucketBars(minuteBars, TF_SECONDS[tf], openSec);
}

/** Quantos pregões são necessários para juntar `HISTORY_BARS[tf]` velas. */
function sessionsNeeded(tf: StackTf, minutes: number): number {
  if (tf === '1D') return HISTORY_BARS['1D'];
  return Math.ceil(HISTORY_BARS[tf] / Math.max(1, Math.ceil((minutes * 60) / TF_SECONDS[tf])));
}

/**
 * Histórico sintético e determinístico (pela seed) dos pregões anteriores ao `day`.
 * O último pregão bate exatamente com o fechamento, a máxima e a mínima anteriores do `day`;
 * os outros andam para trás com regimes persistentes (tendências de dias) e volatilidade em
 * aglomerados. Os pregões mais recentes ganham caminho de 1 min (ponte browniana que respeita o
 * OHLC do dia) para montar 4H, 15m e 5m.
 */
export function syntheticHistory(
  day: MarketDay,
  spec: InstrumentSpec,
  venue: VenueSpec,
  sessionDate: string,
): MarketHistory {
  const rng = createRng(`${day.seed}|${spec.symbol}|history`);
  const minutes = sessionMinutes(venue);
  const n = HISTORY_BARS['1D'];
  const dates = previousSessionDates(venue, sessionDate, n);
  const sigma = spec.sim.dailyVol;
  const baseVolume = spec.sim.volumePerSec * minutes * 60;
  const overnightGap = venue.id === 'CFD_CRYPTO' ? 0 : 0.15;

  interface Daily {
    o: number;
    h: number;
    l: number;
    c: number;
    v: number;
    /** Volatilidade do dia (fração), para o caminho intradiário. */
    sd: number;
  }
  const days = new Array<Daily>(n);
  let close = day.prevClose;
  let regime = 0;
  let logVol = 0;
  for (let i = n - 1; i >= 0; i--) {
    // regime do dia (a favor do tempo): +1 alta, −1 baixa, 0 lateral; dura ~12 pregões
    if (i === n - 1 || rng.next() < 1 / 12) {
      const u = rng.next();
      regime = u < 0.36 ? 0 : u < 0.68 ? 1 : -1;
    }
    logVol = 0.85 * logVol + 0.3 * rng.normal();
    const sd = sigma * Math.min(2.5, Math.max(0.45, Math.exp(logVol)));
    // retorno abertura→fechamento do dia i (o gap noturno entra à parte)
    const r = regime * 0.3 * sd + 0.75 * sd * rng.normal();
    const c = Math.max(1, Math.round(close));
    let o = Math.max(1, Math.round(c * Math.exp(-r)));
    let h: number;
    let l: number;
    if (i === n - 1) {
      h = day.prevHigh;
      l = day.prevLow;
      o = Math.min(h, Math.max(l, o));
    } else {
      h = Math.round(Math.max(o, c) * Math.exp(Math.abs(rng.normal()) * 0.35 * sd));
      l = Math.max(1, Math.round(Math.min(o, c) * Math.exp(-Math.abs(rng.normal()) * 0.35 * sd)));
    }
    h = Math.max(h, o, c);
    l = Math.min(l, o, c);
    const v = Math.max(
      1,
      Math.round(baseVolume * Math.exp(0.25 * rng.normal()) * (1 + (0.5 * Math.abs(r)) / sigma)),
    );
    days[i] = { o, h, l, c, v, sd };
    close = o * Math.exp(-overnightGap * sd * rng.normal());
  }

  const opens = dates.map((d) => sessionOpenSec(venue, d));
  const d1: Bar[] = days.map((d, i) => ({ t: opens[i]!, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v }));

  // caminho de 1 min só para os pregões que alimentam 4H, 15m e 5m
  const intraday = Math.max(
    ...(['4H', '15m', '5m'] as const).map((tf) => sessionsNeeded(tf, minutes)),
  );
  const season = new Float64Array(minutes);
  let seasonSum = 0;
  for (let m = 0; m < minutes; m++) {
    const flat = venue.id === 'CFD_CRYPTO';
    season[m] = flat
      ? 1
      : 0.55 + 1.3 * Math.exp(-(m + 0.5) / 25) + 0.9 * Math.exp(-(minutes - m - 0.5) / 25);
    seasonSum += season[m]!;
  }
  const perTf: Record<'4H' | '15m' | '5m', Bar[]> = { '4H': [], '15m': [], '5m': [] };
  // 1 min nos pregões que alimentam 15m e 5m; 15 min nos mais antigos, que só alimentam o 4H
  const fine = Math.max(sessionsNeeded('15m', minutes), sessionsNeeded('5m', minutes));
  for (let i = Math.max(0, n - intraday); i < n; i++) {
    const d = days[i]!;
    const open = opens[i]!;
    const res = i >= n - fine ? 1 : 15;
    const steps = Math.ceil(minutes / res);
    // o último pregão bate exatamente com a máxima/mínima anteriores do pregão atual; nos
    // outros, uma ponte de escala única (sem trechos achatados) e a vela diária sai do caminho
    let path: number[];
    if (i === n - 1) path = dayPath(d.o, d.h, d.l, d.c, steps, rng);
    else {
      const stepSd = (d.sd * 1.25 * d.c) / Math.sqrt(steps);
      const w = [0];
      for (let k = 1; k < steps; k++) w.push(w[k - 1]! + rng.normal());
      const last = steps - 1;
      path = w.map((x, k) =>
        Math.max(
          1,
          Math.round(
            d.o +
              ((d.c - d.o) * k) / Math.max(1, last) +
              stepSd * (x - (k / Math.max(1, last)) * w[last]!),
          ),
        ),
      );
      path[last] = d.c;
      d.h = Math.max(d.o, ...path);
      d.l = Math.min(d.o, ...path);
    }
    const wick = Math.max(0, (d.h - d.l) / Math.sqrt(steps) / 4);
    const bars: Bar[] = [];
    let given = 0;
    for (let k = 0; k < steps; k++) {
      const o = k ? path[k - 1]! : d.o;
      const c = path[k]!;
      const h = Math.round(Math.max(o, c) + Math.abs(rng.normal()) * wick);
      const l = Math.round(Math.min(o, c) - Math.abs(rng.normal()) * wick);
      let w = 0;
      for (let m = k * res; m < Math.min((k + 1) * res, minutes); m++) w += season[m]!;
      const v = k === steps - 1 ? d.v - given : Math.floor((d.v * w) / seasonSum);
      given += v;
      bars.push({ t: open + k * res * 60, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v });
    }
    if (i === n - 1)
      for (const b of bars) {
        // o último pregão não passa da máxima/mínima anteriores (linhas do gráfico)
        b.h = Math.min(b.h, d.h);
        b.l = Math.max(b.l, d.l);
      }
    else {
      // a vela diária passa a ser a do caminho (com os pavios)
      d1[i]!.h = Math.max(...bars.map((b) => b.h));
      d1[i]!.l = Math.min(...bars.map((b) => b.l));
    }
    for (const tf of ['4H', '15m', '5m'] as const)
      if (i >= n - sessionsNeeded(tf, minutes)) perTf[tf].push(...sessionTf(bars, tf, open));
  }

  return {
    source: 'synthetic',
    bars: {
      '1D': d1.slice(-HISTORY_BARS['1D']),
      '4H': perTf['4H'].slice(-HISTORY_BARS['4H']),
      '15m': perTf['15m'].slice(-HISTORY_BARS['15m']),
      '5m': perTf['5m'].slice(-HISTORY_BARS['5m']),
    },
  };
}

/**
 * Histórico real a partir das barras importadas: os pregões do dataset anteriores a `date`, só
 * dentro do horário do pregão. As datas reais são remapeadas para os pregões anteriores ao
 * `sessionDate` do simulador (o gráfico do replay usa o calendário da sessão), preservando a
 * hora de cada barra. Um tempo gráfico menor que o intervalo das barras fica vazio: velas de 5 min
 * não saem de barras de 15 min.
 */
export function replayHistory(
  allBars: readonly CsvBar[],
  date: string,
  spec: InstrumentSpec,
  venue: VenueSpec,
  sessionDate: string,
  intervalSec: number,
): MarketHistory {
  const T = sessionMinutes(venue) * 60;
  const toTicks = (p: number) =>
    priceToTicksStrict(p, spec.tickSize) ?? Math.round(p / spec.tickSize);
  const byDate = new Map<string, Bar[]>();
  for (const b of allBars) {
    const d = zonedDate(b.t, venue.timeZone);
    if (d >= date) continue;
    const step = Math.round((b.t - zonedTimeToEpoch(d, venue.open, venue.timeZone)) / 1000);
    if (step < 0 || step >= T) continue;
    const list = byDate.get(d) ?? [];
    list.push({
      t: step,
      o: toTicks(b.o),
      h: toTicks(b.h),
      l: toTicks(b.l),
      c: toTicks(b.c),
      v: Math.round(b.v),
    });
    byDate.set(d, list);
  }
  const real = [...byDate.keys()].sort().slice(-HISTORY_BARS['1D']);
  const mapped = previousSessionDates(venue, sessionDate, real.length);
  const out: Record<StackTf, Bar[]> = { '1D': [], '4H': [], '15m': [], '5m': [] };
  real.forEach((d, k) => {
    const open = sessionOpenSec(venue, mapped[k]!);
    const bars = byDate
      .get(d)!
      .sort((a, b) => a.t - b.t)
      .map((b) => ({ ...b, t: open + b.t }));
    for (const tf of STACK_TFS)
      if (tf === '1D' || intervalSec <= TF_SECONDS[tf]) out[tf].push(...sessionTf(bars, tf, open));
  });
  return {
    source: 'replay',
    bars: {
      '1D': out['1D'].slice(-HISTORY_BARS['1D']),
      '4H': out['4H'].slice(-HISTORY_BARS['4H']),
      '15m': out['15m'].slice(-HISTORY_BARS['15m']),
      '5m': out['5m'].slice(-HISTORY_BARS['5m']),
    },
  };
}
