import {
  priceToTicksStrict,
  zonedDate,
  zonedParts,
  zonedTimeToEpoch,
  type InstrumentSpec,
  type VenueSpec,
} from '@yestrading/shared';
import { createRng, type Rng } from '../rng';
import type { MarketDay } from './generator';
import { totalSteps } from './session-time';

/** Barra OHLCV importada (preços decimais, tempo de abertura em epoch ms). */
export interface CsvBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type CsvFormat = 'tradingview' | 'metatrader' | 'profit' | 'generic';

export interface CsvParseResult {
  format: CsvFormat;
  bars: CsvBar[];
  /** Intervalo detectado, em segundos (moda das diferenças). */
  intervalSec: number | null;
  /** O arquivo trazia o fuso (ISO com offset ou unix). Senão, usou `timeZone`. */
  hasZone: boolean;
  errors: string[];
  warnings: string[];
}

const fmtLine = (n: number) => `linha ${n}`;

/** Número em pt-BR (1.234,56) ou en (1,234.56 / 1234.56). */
export function parseNumber(raw: string, decimalComma: boolean): number {
  const s = raw.trim().replace(/\s/g, '');
  if (!s) return NaN;
  const norm = decimalComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  return /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(norm) ? Number(norm) : NaN;
}

/** Data/hora sem fuso → epoch, interpretando no fuso dado. Aceita segundos. */
function naiveToEpoch(date: string, time: string, timeZone: string): number {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim());
  if (!m) return NaN;
  const base = zonedTimeToEpoch(date, `${m[1]!.padStart(2, '0')}:${m[2]}`, timeZone);
  return base + Number(m[3] ?? 0) * 1000;
}

/** Normaliza datas comuns para YYYY-MM-DD. */
function isoDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // DD/MM/YYYY (Profit, pt-BR)
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

const norm = (h: string) =>
  h.trim().replace(/^<|>$/g, '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Lê OHLCV exportado do TradingView, MetaTrader ou Profit (ou um CSV genérico com cabeçalho).
 * `timeZone`: fuso das datas sem fuso (MetaTrader usa o horário do servidor da corretora).
 */
export function parseOhlcvCsv(text: string, timeZone: string): CsvParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text
    .replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '') // BOM do UTF-8 (Excel)
    .split(/\r?\n/)
    .map((l, i) => ({ l: l.trim(), n: i + 1 }))
    .filter((x) => x.l);
  const empty = (format: CsvFormat, e: string): CsvParseResult => ({
    format,
    bars: [],
    intervalSec: null,
    hasZone: false,
    errors: [e],
    warnings,
  });
  if (lines.length < 2) return empty('generic', 'Arquivo vazio ou sem linhas de dados.');

  const head = lines[0]!.l;
  const sep = head.includes('\t')
    ? '\t'
    : head.split(';').length > head.split(',').length
      ? ';'
      : ',';
  const cols = head.split(sep).map(norm);
  const find = (...names: string[]) => cols.findIndex((c) => names.includes(c));

  const iDate = find('date', 'data', 'datetime', 'time', 'timestamp', 'data/hora');
  const iTime = find('time', 'hora');
  const iO = find('open', 'abertura', 'o');
  const iH = find('high', 'maximo', 'maxima', 'h');
  const iL = find('low', 'minimo', 'minima', 'l');
  const iC = find('close', 'fechamento', 'ultimo', 'c');
  const iV = find('volume', 'vol', 'tickvol', 'quantidade', 'v');
  if (iO < 0 || iH < 0 || iL < 0 || iC < 0 || iDate < 0)
    return empty(
      'generic',
      'Cabeçalho não reconhecido: são necessárias as colunas de data/hora, abertura, máxima, mínima e fechamento.',
    );

  const format: CsvFormat = head.startsWith('<DATE>')
    ? 'metatrader'
    : cols.includes('abertura') || cols.includes('fechamento')
      ? 'profit'
      : cols[0] === 'time' && iTime === iDate
        ? 'tradingview'
        : 'generic';
  // coluna de hora separada só quando é outra coluna
  const timeCol = iTime >= 0 && iTime !== iDate ? iTime : -1;
  // se a vírgula separa as colunas, não pode ser decimal (senão "101.25,1500" virava 10125)
  const decimalComma =
    sep === ';' || (sep !== ',' && lines.slice(1, 6).some((x) => /\d,\d{1,4}(;|$)/.test(x.l)));

  let hasZone = false;
  const bars: CsvBar[] = [];
  for (const { l, n } of lines.slice(1)) {
    const f = l.split(sep).map((x) => x.trim().replace(/^"|"$/g, ''));
    const rawDate = f[iDate] ?? '';
    let t: number;
    if (/^\d{9,13}$/.test(rawDate)) {
      t = rawDate.length > 11 ? Number(rawDate) : Number(rawDate) * 1000; // unix
      hasZone = true;
    } else if (/[T ]\d{1,2}:\d{2}/.test(rawDate) && /([+-]\d{2}:?\d{2}|Z)$/.test(rawDate)) {
      t = Date.parse(rawDate.replace(' ', 'T'));
      hasZone = true;
    } else if (timeCol >= 0) {
      const d = isoDate(rawDate);
      t = d ? naiveToEpoch(d, f[timeCol] ?? '', timeZone) : NaN;
    } else {
      const m = /^(.+?)[T ](\d{1,2}:\d{2}(?::\d{2})?)$/.exec(rawDate);
      const d = m ? isoDate(m[1]!) : null;
      t = d ? naiveToEpoch(d, m![2]!, timeZone) : NaN;
    }
    const num = (i: number) => (i < 0 ? 0 : parseNumber(f[i] ?? '', decimalComma));
    const bar = { t, o: num(iO), h: num(iH), l: num(iL), c: num(iC), v: iV < 0 ? 0 : num(iV) };
    if (!Number.isFinite(t)) {
      errors.push(
        `${fmtLine(n)}: data/hora inválida (${rawDate}${timeCol >= 0 ? ` ${f[timeCol]}` : ''}).`,
      );
      continue;
    }
    if (![bar.o, bar.h, bar.l, bar.c].every((x) => Number.isFinite(x) && x > 0)) {
      errors.push(`${fmtLine(n)}: preço inválido.`);
      continue;
    }
    if (bar.h < Math.max(bar.o, bar.c) || bar.l > Math.min(bar.o, bar.c) || bar.h < bar.l) {
      errors.push(`${fmtLine(n)}: OHLC inconsistente (máxima/mínima fora da abertura/fechamento).`);
      continue;
    }
    if (!Number.isFinite(bar.v) || bar.v < 0) bar.v = 0;
    bars.push(bar);
    if (errors.length > 20) break;
  }
  if (errors.length > 20) errors.push('Muitos erros: confira o formato e o separador.');

  // Profit exporta do mais recente para o mais antigo: ordena e remove duplicados
  bars.sort((a, b) => a.t - b.t);
  const uniq = bars.filter((b, i) => i === 0 || b.t !== bars[i - 1]!.t);
  if (uniq.length < bars.length)
    warnings.push(`${bars.length - uniq.length} barra(s) duplicada(s) ignorada(s).`);

  const diffs = new Map<number, number>();
  for (let i = 1; i < uniq.length; i++) {
    const d = (uniq[i]!.t - uniq[i - 1]!.t) / 1000;
    diffs.set(d, (diffs.get(d) ?? 0) + 1);
  }
  const intervalSec = [...diffs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  if (!hasZone) warnings.push(`Datas sem fuso: interpretadas no fuso ${timeZone}.`);
  return { format, bars: uniq, intervalSec, hasZone, errors, warnings };
}

export interface ReplayDayInfo {
  date: string;
  bars: number;
  firstTime: string;
  lastTime: string;
}

/** Dias (no fuso da bolsa) presentes nas barras, com a cobertura de cada um. */
export function replayDays(bars: readonly CsvBar[], venue: VenueSpec): ReplayDayInfo[] {
  const map = new Map<string, CsvBar[]>();
  for (const b of bars) {
    const d = zonedDate(b.t, venue.timeZone);
    map.set(d, [...(map.get(d) ?? []), b]);
  }
  return [...map.entries()].map(([date, bs]) => ({
    date,
    bars: bs.length,
    firstTime: zonedParts(bs[0]!.t, venue.timeZone).hms.slice(0, 5),
    lastTime: zonedParts(bs.at(-1)!.t, venue.timeZone).hms.slice(0, 5),
  }));
}

/** Ponte browniana de `a` até `b` em `k` passos (k ≥ 1), em ticks, com `sigma` por passo. */
function bridge(a: number, b: number, k: number, sigma: number, rng: Rng): number[] {
  const w = [0];
  for (let i = 1; i <= k; i++) w.push(w[i - 1]! + sigma * rng.normal());
  return w.map((x, i) => a + ((b - a) * i) / k + x - (i / k) * w[k]!);
}

/**
 * Caminho intrabarra de N segundos que abre em o, fecha em c e toca exatamente h e l.
 * Com N ≥ 4 todos os pontos são respeitados; com barras mais curtas, prioriza os extremos e o
 * fechamento.
 */
export function intrabarPath(
  o: number,
  h: number,
  l: number,
  c: number,
  n: number,
  rng: Rng,
): number[] {
  if (n <= 1) return [c];
  if (h === l) return new Array<number>(n).fill(c);
  // ordem dos extremos: na barra de alta, mais provável fazer a mínima primeiro
  const lowFirst = rng.next() < (c >= o ? 0.65 : 0.35);
  const e1 = lowFirst ? l : h;
  const e2 = lowFirst ? h : l;
  if (n < 4) return n === 2 ? [e1, e2 === c ? c : e2] : [e1, e2, c];
  const last = n - 1;
  const t1 = 1 + Math.floor(rng.next() * (last - 2)); // 1 … last−2
  const t2 = t1 + 1 + Math.floor(rng.next() * (last - 1 - t1)); // t1+1 … last−1
  const sigma = (h - l) / Math.sqrt(n) / 2;
  const path = new Array<number>(n);
  const seg = (a: number, b: number, from: number, to: number) => {
    const xs = bridge(a, b, to - from, sigma, rng);
    for (let i = 0; i < xs.length; i++) path[from + i] = xs[i]!;
  };
  seg(o, e1, 0, t1);
  seg(e1, e2, t1, t2);
  seg(e2, c, t2, last);
  const out = path.map((x) => Math.min(h, Math.max(l, Math.round(x))));
  out[0] = o;
  out[t1] = e1;
  out[t2] = e2;
  out[last] = c;
  return out;
}

export interface ReplayBuild {
  day: MarketDay;
  warnings: string[];
  /** Passo do fim dos dados (depois disso o preço fica parado, sem volume). */
  dataEndStep: number;
}

/**
 * Monta um pregão a partir de barras reais de um dia: cada barra vira um caminho por segundo
 * (ponte browniana que respeita o OHLC), sem olhar o futuro além da própria barra.
 * Determinístico pela `seed`.
 */
export function dayFromBars(
  allBars: readonly CsvBar[],
  date: string,
  spec: InstrumentSpec,
  venue: VenueSpec,
  seed: string,
): ReplayBuild {
  const warnings: string[] = [];
  const T = totalSteps(venue);
  const open = zonedTimeToEpoch(date, venue.open, venue.timeZone);
  const toTicks = (p: number) => {
    const t = priceToTicksStrict(p, spec.tickSize);
    return t ?? Math.round(p / spec.tickSize);
  };
  let offTick = 0;
  const inDay: Array<CsvBar & { step: number }> = [];
  let prior: CsvBar[] = [];
  for (const b of allBars) {
    const step = Math.round((b.t - open) / 1000);
    if (zonedDate(b.t, venue.timeZone) < date) prior.push(b);
    else if (step >= 0 && step < T && zonedDate(b.t, venue.timeZone) === date)
      inDay.push({ ...b, step });
  }
  const outside =
    allBars.filter((b) => zonedDate(b.t, venue.timeZone) === date).length - inDay.length;
  if (outside > 0)
    warnings.push(
      `${outside} barra(s) fora do horário do pregão (${venue.open}–${venue.close}) ignorada(s).`,
    );
  if (!inDay.length) throw new Error(`Nenhuma barra do dia ${date} dentro do horário do pregão.`);
  prior = prior.filter(
    (b) => zonedDate(b.t, venue.timeZone) === zonedDate(prior.at(-1)!.t, venue.timeZone),
  );

  const rng = createRng(`${seed}|replay|${spec.symbol}|${date}`);
  const last = new Int32Array(T);
  const volume = new Int32Array(T);
  const spread = new Uint16Array(T).fill(Math.max(1, spec.sim.baseSpreadTicks));
  const side = new Int8Array(T);
  const liquidity = new Float32Array(T).fill(1);

  // intervalo típico (moda): cada barra ocupa esse tempo; buracos ficam parados
  const gaps = new Map<number, number>();
  for (let i = 1; i < inDay.length; i++) {
    const d = inDay[i]!.step - inDay[i - 1]!.step;
    gaps.set(d, (gaps.get(d) ?? 0) + 1);
  }
  const interval = [...gaps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 60;

  let cursor = 0;
  let cur = toTicks(inDay[0]!.o);
  for (let i = 0; i < inDay.length; i++) {
    const b = inDay[i]!;
    const next = inDay[i + 1]?.step ?? T;
    const n = Math.max(1, Math.min(next - b.step, interval, T - b.step));
    // buraco nos dados: preço parado no último fechamento, sem volume
    for (; cursor < b.step; cursor++) last[cursor] = cur;
    const ticks = [b.o, b.h, b.l, b.c].map((p) => {
      const t = priceToTicksStrict(p, spec.tickSize);
      if (t === null) offTick++;
      return toTicks(p);
    }) as [number, number, number, number];
    const path = intrabarPath(ticks[0], ticks[1], ticks[2], ticks[3], n, rng);
    // volume distribuído pela variação de preço (inteiros, soma preservada)
    const weights = path.map((p, k) => Math.abs(p - (k ? path[k - 1]! : cur)) + 1);
    const wsum = weights.reduce((a, x) => a + x, 0);
    let given = 0;
    for (let k = 0; k < n && cursor < T; k++, cursor++) {
      last[cursor] = path[k]!;
      const v =
        k === n - 1 ? Math.round(b.v) - given : Math.floor((Math.round(b.v) * weights[k]!) / wsum);
      volume[cursor] = Math.max(0, v);
      given += Math.max(0, v);
      const prev = cursor ? last[cursor - 1]! : path[0]!;
      side[cursor] = path[k]! > prev ? 1 : path[k]! < prev ? -1 : rng.next() < 0.5 ? 1 : -1;
    }
    cur = last[cursor - 1] ?? cur;
  }
  const dataEndStep = cursor - 1;
  for (; cursor < T; cursor++) {
    last[cursor] = cur;
    side[cursor] = 1;
  }
  if (offTick)
    warnings.push(`${offTick} preço(s) fora do tick de ${spec.tickSize} arredondado(s).`);
  if (dataEndStep < T - 1)
    warnings.push(
      `Os dados acabam antes do fechamento: o preço fica parado depois das ${zonedParts(open + dataEndStep * 1000, venue.timeZone).hms.slice(0, 5)}.`,
    );

  const prevClose = prior.length ? toTicks(prior.at(-1)!.c) : toTicks(inDay[0]!.o);
  const prevHigh = prior.length ? Math.max(...prior.map((b) => toTicks(b.h))) : prevClose;
  const prevLow = prior.length ? Math.min(...prior.map((b) => toTicks(b.l))) : prevClose;
  const minutes = Math.ceil(T / 60);
  return {
    day: {
      seed,
      symbol: spec.symbol,
      tickSize: spec.tickSize,
      totalSteps: T,
      last,
      volume,
      spread,
      side,
      liquidity,
      regime: new Uint8Array(minutes),
      depthPerLevel: spec.sim.depthPerLevel,
      prevClose,
      prevHigh,
      prevLow,
      calendar: [],
      bookSalt: createRng(`${seed}|${spec.symbol}|book`).int(0, 2 ** 31 - 1),
      scenario: 'auto',
    },
    warnings,
    dataEndStep,
  };
}
