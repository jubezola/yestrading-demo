import { atr, ema, type Hlc } from './indicators';
import { buildBars, type Bar } from './market/bars';
import type { MarketDay } from './market/generator';
import {
  STACK_TFS,
  TF_SECONDS,
  timeframeSeries,
  type MarketHistory,
  type StackTf,
} from './market/history';

export type TfTrend = 'alta' | 'baixa' | 'lateral';
export type TradeSide = 'long' | 'short';

/** Papel de cada tempo no stack: de cima para baixo, quem decide a direção e quem decide a hora. */
export const TF_ROLE: Record<StackTf, string> = {
  '1D': 'Contexto',
  '4H': 'Direção',
  '15m': 'Setup',
  '5m': 'Gatilho',
};

/** Quanto tempo dura cada vela, por extenso. */
export const TF_CANDLE: Record<StackTf | '1m', string> = {
  '1D': '1 pregão por vela',
  '4H': '4 horas por vela',
  '15m': '15 minutos por vela',
  '5m': '5 minutos por vela',
  '1m': '1 minuto por vela',
};

/** Inclinação da EMA 21 (em ATR do próprio tempo, a cada 5 velas) abaixo da qual é lateral. */
export const FLAT_SLOPE_ATR = 0.15;
/** Velas mínimas para ler a tendência: EMA 21 + 5 velas de inclinação + 1. */
export const MIN_TREND_BARS = 27;

export interface TfReading {
  tf: StackTf;
  /** null = poucas velas para ler (menos de 27). */
  trend: TfTrend | null;
  /** Inclinação da EMA 21 nas últimas 5 velas, em ATR(14) do mesmo tempo. */
  slopeAtr: number | null;
  ema21: number | null;
  close: number | null;
  bars: number;
}

/** Tendência de uma série pela EMA 21: inclinada e com o preço do lado certo dela. */
export function readTrend(bars: readonly Hlc[]): Omit<TfReading, 'tf'> {
  const closes = bars.map((b) => b.c);
  const close = closes.length ? closes[closes.length - 1]! : null;
  if (bars.length < MIN_TREND_BARS)
    return { trend: null, slopeAtr: null, ema21: null, close, bars: bars.length };
  const e = ema(closes, 21);
  const a = atr(bars, 14);
  const now = e[e.length - 1]!;
  const before = e[e.length - 6]!;
  const atrNow = a[a.length - 1]!;
  if (!Number.isFinite(now) || !Number.isFinite(before) || !(atrNow > 0))
    return {
      trend: 'lateral',
      slopeAtr: null,
      ema21: Number.isFinite(now) ? now : null,
      close,
      bars: bars.length,
    };
  const slope = (now - before) / atrNow;
  const trend: TfTrend =
    slope > FLAT_SLOPE_ATR && close! > now
      ? 'alta'
      : slope < -FLAT_SLOPE_ATR && close! < now
        ? 'baixa'
        : 'lateral';
  return { trend, slopeAtr: Number(slope.toFixed(2)), ema21: now, close, bars: bars.length };
}

export type StackLevel =
  'alinhado' | 'aguardar_gatilho' | 'pullback' | 'conflito' | 'lateral' | 'sem_dados';

export interface StackVerdict {
  readings: TfReading[];
  /** Lado que os tempos maiores (1D e 4H) deixam operar. */
  allowed: TradeSide | 'both' | 'none';
  /** Viés forte = 1D e 4H na mesma direção; fraco = um deles lateral. */
  strength: 'forte' | 'fraco' | null;
  level: StackLevel;
  /** Quantos dos 4 tempos apontam na direção do viés. */
  agreeing: number;
  title: string;
  detail: string;
}

const dir = (t: TfTrend | null | undefined): -1 | 0 | 1 | null =>
  t === undefined || t === null ? null : t === 'alta' ? 1 : t === 'baixa' ? -1 : 0;
const word = (t: TfTrend | null) =>
  t === null ? 'sem dados' : t === 'lateral' ? 'lateral' : `em ${t}`;

/**
 * Veredito do stack de tempos gráficos: 1D e 4H dão a direção, 15m o setup e 5m o gatilho.
 * Nunca decide por um tempo só: a direção sai dos dois maiores e a entrada espera os menores.
 */
export function stackVerdict(readings: readonly TfReading[]): StackVerdict {
  const get = (tf: StackTf) => readings.find((r) => r.tf === tf)?.trend ?? null;
  const d1 = get('1D');
  const h4 = get('4H');
  const m15 = get('15m');
  const m5 = get('5m');
  const base = { readings: [...readings] };

  if (d1 === null && h4 === null)
    return {
      ...base,
      allowed: 'both',
      strength: null,
      level: 'sem_dados',
      agreeing: 0,
      title: 'Sem dados dos tempos maiores',
      detail: `O stack precisa de ${MIN_TREND_BARS} velas no 1D e no 4H para ler a direção. Até lá, leia o contexto no gráfico diário antes de entrar.`,
    };

  const dd = dir(d1);
  const dh = dir(h4);
  if (dd && dh && dd !== dh)
    return {
      ...base,
      allowed: 'none',
      strength: null,
      level: 'conflito',
      agreeing: 0,
      title: `Conflito: 1D ${word(d1)}, 4H ${word(h4)}`,
      detail:
        'Os tempos maiores discordam. Fique de fora ou espere o 4H voltar para o lado do 1D; entrar agora é apostar num tempo só.',
    };

  const bias = dd || dh;
  if (!bias)
    return {
      ...base,
      allowed: 'both',
      strength: null,
      level: 'lateral',
      agreeing: 0,
      title: 'Tempos maiores laterais',
      detail:
        'Sem tendência no 1D nem no 4H. Só reversões nos extremos (máxima e mínima anteriores, VWAP), nos dois sentidos, com alvos curtos.',
    };

  const strength = dd && dh ? 'forte' : 'fraco';
  const side: TradeSide = bias > 0 ? 'long' : 'short';
  const verb = side === 'long' ? 'compra' : 'venda';
  const trendWord = side === 'long' ? 'alta' : 'baixa';
  const agreeing = [d1, h4, m15, m5].filter((t) => dir(t) === bias).length;
  const weak =
    strength === 'fraco' ? ` Viés fraco (${dd ? '4H' : '1D'} lateral): metade da mão.` : '';
  const against = side === 'long' ? 'Vendas' : 'Compras';

  if (dir(m15) === -bias)
    return {
      ...base,
      allowed: side,
      strength,
      level: 'pullback',
      agreeing,
      title: `Viés de ${verb}, 15m corrigindo`,
      detail: `O 15m está contra o 1D/4H: é correção, não virada. Não opere a correção; espere o 15m voltar a ${trendWord} e o 5m dar o gatilho.${weak}`,
    };
  if (dir(m15) === bias && dir(m5) === bias)
    return {
      ...base,
      allowed: side,
      strength,
      level: 'alinhado',
      agreeing,
      title: `Alinhado para ${verb} (${agreeing}/4)`,
      detail: `1D, 4H, 15m e 5m apontam para ${trendWord}. Procure ${verb} no 5m em pullback (EMA/VWAP), com stop atrás do último fundo/topo. ${against} ficam fora do plano.${weak}`,
    };
  return {
    ...base,
    allowed: side,
    strength,
    level: 'aguardar_gatilho',
    agreeing,
    title: `Viés de ${verb}: espere o gatilho`,
    detail: `Os tempos maiores apontam para ${trendWord}, mas ${dir(m15) === bias ? 'o 5m' : 'o 15m'} ainda não confirmou. Espere o ${dir(m15) === bias ? '5m' : '15m'} virar a favor antes de entrar. ${against} ficam fora do plano.${weak}`,
  };
}

/** Lê os quatro tempos a partir das séries já montadas (histórico + pregão atual). */
export function timeframeStack(series: Record<StackTf, readonly Hlc[]>): StackVerdict {
  return stackVerdict(STACK_TFS.map((tf) => ({ tf, ...readTrend(series[tf]) })));
}

/** O lado da entrada é permitido pelo stack? (`none` = conflito: nenhum lado.) */
export function sideAllowed(v: Pick<StackVerdict, 'allowed'>, side: TradeSide): boolean {
  return v.allowed === 'both' || v.allowed === side;
}

/** Stack no passo `step` do pregão, só com dados até ali (sem olhar o futuro). */
export function stackAt(
  day: MarketDay,
  history: MarketHistory | null,
  openSec: number,
  step: number,
): StackVerdict {
  const today: Bar[] = buildBars(day, 60, Math.max(0, step)).map((b) => ({
    ...b,
    t: openSec + b.t,
  }));
  const series = Object.fromEntries(
    STACK_TFS.map((tf) => [tf, timeframeSeries(history, tf, today, openSec)]),
  ) as Record<StackTf, Bar[]>;
  return timeframeStack(series);
}

/**
 * Segundos até a vela atual de `tf` fechar, no relógio do pregão. A vela diária e a última de
 * cada tempo fecham no fim do pregão.
 */
export function candleCloseIn(
  tf: StackTf | '1m',
  nowSec: number,
  openSec: number,
  closeSec: number,
): number {
  const span = TF_SECONDS[tf];
  const next = openSec + (Math.floor((nowSec - openSec) / span) + 1) * span;
  return Math.max(0, Math.min(next, closeSec) - nowSec);
}
