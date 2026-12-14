import { create } from 'zustand';
import {
  STACK_TFS,
  TF_CANDLE,
  TF_ROLE,
  candleCloseIn,
  timeframeSeries,
  timeframeStack,
  type Bar,
  type ChartTf,
  type MarketHistory,
  type StackTf,
  type StackVerdict,
} from '@yestrading/engine';
import type { BarDto, HistoryDto } from '@yestrading/shared';
import type { LiveSessionState } from './connection';

/** Tempos do gráfico, do maior ao menor. O stack é 1D/4H/15m/5m; o 1 min fica para o fluxo fino. */
export const CHART_TFS: ReadonlyArray<{
  id: ChartTf;
  label: string;
  candle: string;
  short: string;
}> = [
  { id: '1D', label: '1D', candle: TF_CANDLE['1D'], short: '1 pregão' },
  { id: '4H', label: '4H', candle: TF_CANDLE['4H'], short: '4 h' },
  { id: '15m', label: '15m', candle: TF_CANDLE['15m'], short: '15 min' },
  { id: '5m', label: '5m', candle: TF_CANDLE['5m'], short: '5 min' },
  { id: '1m', label: '1m', candle: TF_CANDLE['1m'], short: '1 min' },
];

export { STACK_TFS, TF_ROLE, TF_CANDLE };
export type { ChartTf, StackTf, StackVerdict };

/** Tempo aberto no gráfico (o painel do stack troca o gráfico ao clicar numa linha). */
export const useChartTf = create<{ tf: ChartTf; setTf: (tf: ChartTf) => void }>((set) => ({
  tf: '5m',
  setTf: (tf) => set({ tf }),
}));

const toBar = (b: BarDto): Bar => ({
  t: b.time,
  o: b.open,
  h: b.high,
  l: b.low,
  c: b.close,
  v: b.volume,
});
const toDto = (b: Bar): BarDto => ({
  time: b.t,
  open: b.o,
  high: b.h,
  low: b.l,
  close: b.c,
  volume: b.v,
});

const histCache = new WeakMap<HistoryDto, MarketHistory>();
function historyOf(h: HistoryDto | undefined): MarketHistory | null {
  if (!h) return null;
  let m = histCache.get(h);
  if (!m) {
    m = {
      source: h.source,
      bars: {
        '1D': h.bars['1D'].map(toBar),
        '4H': h.bars['4H'].map(toBar),
        '15m': h.bars['15m'].map(toBar),
        '5m': h.bars['5m'].map(toBar),
      },
    };
    histCache.set(h, m);
  }
  return m;
}

const openSecOf = (s: LiveSessionState) => Math.round(s.meta.openEpochMs / 1000);

/** Velas de um tempo gráfico: pregões anteriores + pregão atual agregado a partir da abertura. */
export function seriesFor(s: LiveSessionState, tf: ChartTf): BarDto[] {
  return timeframeSeries(historyOf(s.history), tf, s.bars.map(toBar), openSecOf(s)).map(toDto);
}

const stackCache = new WeakMap<BarDto[], StackVerdict>();
/** Leitura do stack 1D/4H/15m/5m com os dados até agora (memorizada por atualização de barras). */
export function sessionStack(s: LiveSessionState): StackVerdict {
  const hit = stackCache.get(s.bars);
  if (hit) return hit;
  const today = s.bars.map(toBar);
  const history = historyOf(s.history);
  const open = openSecOf(s);
  const series = Object.fromEntries(
    STACK_TFS.map((tf) => [tf, timeframeSeries(history, tf, today, open)]),
  ) as Record<StackTf, Bar[]>;
  const v = timeframeStack(series);
  stackCache.set(s.bars, v);
  return v;
}

/** Segundos (do relógio do pregão) até a vela atual de `tf` fechar. */
export function candleCloseInSession(s: LiveSessionState, tf: ChartTf): number {
  const open = openSecOf(s);
  return candleCloseIn(tf, Math.floor(s.market.time / 1000), open, open + s.meta.totalSteps);
}

/** 125 → "2:05"; 4000 → "1:06:40". */
export function countdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
