import { useEffect, useMemo, useRef } from 'react';
import {
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { getInstrument, type BarDto } from '@yestrading/shared';
import { ema, vwap } from '@yestrading/engine';
import type { LiveSessionState } from '../lib/connection';
import { registerChartCapture } from '../lib/chartCapture';
import { request } from '../lib/connection';
import { clockIn, venueTz } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { roundToTick } from '../lib/ticket';
import { getLocale } from '../lib/i18n';
import {
  CHART_TFS,
  candleCloseInSession,
  countdown,
  seriesFor,
  useChartTf,
  type ChartTf,
} from '../lib/timeframes';
import { TF_SECONDS } from '@yestrading/engine';

/** VWAP é do pregão: só faz sentido nos tempos intradiários menores. */
const VWAP_TFS: ReadonlySet<ChartTf> = new Set(['15m', '5m', '1m']);

function dateIn(epochMs: number, timeZone: string, withTime: boolean): string {
  return new Intl.DateTimeFormat(getLocale(), {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(epochMs);
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

interface Series {
  candles: ISeriesApi<'Candlestick'>;
  volume: ISeriesApi<'Histogram'>;
  ema9: ISeriesApi<'Line'>;
  ema20: ISeriesApi<'Line'>;
  vwap: ISeriesApi<'Line'>;
  markers: ISeriesMarkersPluginApi<Time>;
}

interface OrderLine {
  id: string;
  field: 'stop' | 'limit';
  price: number;
  line: IPriceLine;
}

export function Chart({ session }: { session: LiveSessionState }) {
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<Series | null>(null);
  const orderLines = useRef<OrderLine[]>([]);
  const staticLines = useRef<IPriceLine[]>([]);
  const lastKey = useRef<string>('');
  const lastTime = useRef<number>(0);
  const { tf, setTf } = useChartTf();
  const tfRef = useRef<ChartTf>(tf);
  const { theme, palette } = usePrefs();
  const spec = getInstrument(session.meta.symbol);
  const tz = venueTz(session.meta.venueId);
  const openSec = Math.round(session.meta.openEpochMs / 1000);
  const tfInfo = CHART_TFS.find((t) => t.id === tf)!;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bars = useMemo(() => seriesFor(session, tf), [session.bars, session.history, tf]);

  // o formatador de datas do eixo lê o tempo atual (1D mostra data; intradiário, hora)
  useEffect(() => {
    tfRef.current = tf;
  }, [tf]);

  // cria o gráfico uma vez por sessão
  useEffect(() => {
    if (!box.current) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: cssVar('--c-muted'),
        fontFamily: 'IBM Plex Sans Condensed, sans-serif',
        attributionLogo: true,
      },
      grid: { vertLines: { color: cssVar('--c-line') }, horzLines: { color: cssVar('--c-line') } },
      rightPriceScale: { borderColor: cssVar('--c-line') },
      timeScale: {
        borderColor: cssVar('--c-line'),
        timeVisible: true,
        secondsVisible: false,
        // 1D mostra a data; 4H, data e hora; os intradiários, a hora da bolsa
        tickMarkFormatter: (t: Time) =>
          tfRef.current === '1D'
            ? dateIn((t as number) * 1000, tz, false)
            : clockIn((t as number) * 1000, tz, false),
      },
      localization: {
        locale: getLocale(),
        timeFormatter: (t: Time) =>
          tfRef.current === '1D' || tfRef.current === '4H'
            ? dateIn((t as number) * 1000, tz, tfRef.current === '4H')
            : clockIn((t as number) * 1000, tz, false),
      },
      crosshair: { mode: 0 },
    });
    const priceFormat = {
      type: 'price' as const,
      precision: spec.priceDecimals,
      minMove: spec.tickSize,
    };
    const candles = chart.addSeries(CandlestickSeries, { priceFormat });
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const line = (color: string) =>
      chart.addSeries(LineSeries, {
        color,
        lineWidth: 1,
        priceFormat,
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
      });
    const s: Series = {
      candles,
      volume,
      ema9: line(cssVar('--c-warn')),
      ema20: line('#8da3a9'),
      vwap: line('#b9a8ff'),
      markers: createSeriesMarkers(candles, []),
    };
    chartRef.current = chart;
    seriesRef.current = s;
    lastKey.current = '';
    registerChartCapture(() => {
      try {
        return chart.takeScreenshot().toDataURL('image/png');
      } catch {
        return null;
      }
    });
    return () => {
      registerChartCapture(null);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      orderLines.current = [];
      staticLines.current = [];
    };
  }, [session.meta.id, spec.priceDecimals, spec.tickSize, tz]);

  // cores seguem tema e paleta (alta/baixa configuráveis)
  useEffect(() => {
    const chart = chartRef.current;
    const s = seriesRef.current;
    if (!chart || !s) return;
    const up = cssVar('--c-up');
    const down = cssVar('--c-down');
    chart.applyOptions({
      layout: { textColor: cssVar('--c-muted') },
      grid: { vertLines: { color: cssVar('--c-line') }, horzLines: { color: cssVar('--c-line') } },
    });
    s.candles.applyOptions({
      upColor: up,
      downColor: down,
      wickUpColor: up,
      wickDownColor: down,
      borderVisible: false,
    });
    s.vwap.applyOptions({ color: cssVar('--c-brand') });
    s.ema9.applyOptions({ color: cssVar('--c-warn') });
    s.ema20.applyOptions({ color: cssVar('--c-muted') });
    lastKey.current = ''; // força redesenho do volume com as novas cores
  }, [theme, palette, session.meta.id]);

  // dados: carga completa ao trocar sessão/timeframe, incremental nas atualizações
  useEffect(() => {
    const s = seriesRef.current;
    if (!s || bars.length === 0) return;
    const up = cssVar('--c-up');
    const down = cssVar('--c-down');
    const toCandle = (b: BarDto) => ({
      time: b.time as UTCTimestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    });
    const toVol = (b: BarDto) => ({
      time: b.time as UTCTimestamp,
      value: b.volume,
      color: `${b.close >= b.open ? up : down}66`,
    });
    const closes = bars.map((b) => b.close);
    const e9 = ema(closes, 9);
    const e20 = ema(closes, 20);
    // VWAP do pregão atual: começa na abertura e não existe no 4H/1D
    const first = VWAP_TFS.has(tf) ? bars.findIndex((b) => b.time >= openSec) : -1;
    const vw =
      first < 0
        ? bars.map(() => NaN)
        : [
            ...bars.slice(0, first).map(() => NaN),
            ...vwap(
              bars.slice(first).map((b) => ({ h: b.high, l: b.low, c: b.close, v: b.volume })),
            ).vwap,
          ];
    const pt = (arr: number[], i: number) => ({
      time: bars[i]!.time as UTCTimestamp,
      value: arr[i]!,
    });
    const key = `${session.meta.id}|${tf}`;
    const valid = (arr: number[]) => arr.flatMap((v, i) => (Number.isNaN(v) ? [] : [pt(arr, i)]));
    const full = () => {
      s.candles.setData(bars.map(toCandle));
      s.volume.setData(bars.map(toVol));
      s.ema9.setData(valid(e9));
      s.ema20.setData(valid(e20));
      s.vwap.setData(valid(vw));
    };
    if (lastKey.current !== key) {
      lastKey.current = key;
      full();
      lastTime.current = bars[bars.length - 1]!.time;
      chartRef.current?.timeScale().scrollToRealTime();
      return;
    }
    try {
      // update() só aceita a última barra já desenhada ou barras novas depois dela
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i]!;
        if (b.time < lastTime.current) continue;
        s.candles.update(toCandle(b));
        s.volume.update(toVol(b));
        if (!Number.isNaN(e9[i]!)) s.ema9.update(pt(e9, i));
        if (!Number.isNaN(e20[i]!)) s.ema20.update(pt(e20, i));
        if (!Number.isNaN(vw[i]!)) s.vwap.update(pt(vw, i));
      }
    } catch (err) {
      // a biblioteca recusa atualizar um ponto mais antigo que o último: recarrega tudo
      console.warn('[YeStrading] atualização incremental do gráfico recusada; recarregando', err);
      full();
    }
    lastTime.current = bars[bars.length - 1]!.time;
  }, [bars, session.meta.id, tf, theme, palette, openSec]);

  // marcadores: execuções e resultado em R na saída
  const fillsKey = `${session.fills.length}|${session.trades.length}|${tf}`;
  useEffect(() => {
    const s = seriesRef.current;
    if (!s) return;
    // a vela que contém o passo, contada da abertura do pregão (como as séries)
    const span = TF_SECONDS[tf];
    const toTime = (step: number) => (openSec + Math.floor(step / span) * span) as UTCTimestamp;
    const up = cssVar('--c-up');
    const down = cssVar('--c-down');
    const markers: SeriesMarker<Time>[] = session.fills.map((f) => ({
      time: toTime(f.step),
      position: f.side === 'buy' ? 'belowBar' : 'aboveBar',
      shape: f.side === 'buy' ? 'arrowUp' : 'arrowDown',
      color: f.side === 'buy' ? up : down,
      text: `${f.side === 'buy' ? 'C' : 'V'} ${f.qty}`,
    }));
    for (const t of session.trades) {
      if (t.closeStep === null || t.r === null) continue;
      markers.push({
        time: toTime(t.closeStep),
        position: 'aboveBar',
        shape: 'circle',
        color: t.r >= 0 ? up : down,
        text: `${t.id} ${t.r >= 0 ? '+' : ''}${t.r.toFixed(1)}R`,
      });
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    s.markers.setMarkers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillsKey, session.meta.id, theme, palette]);

  // linhas: ordens ativas (arrastáveis), preço médio e níveis do dia anterior
  const ordersKey =
    session.orders.map((o) => `${o.id}:${o.stop ?? ''}:${o.limit ?? ''}:${o.status}`).join('|') +
    `|${session.position?.avgPrice ?? ''}|${theme}|${palette}`;
  useEffect(() => {
    const s = seriesRef.current;
    if (!s) return;
    for (const l of orderLines.current) s.candles.removePriceLine(l.line);
    for (const l of staticLines.current) s.candles.removePriceLine(l);
    orderLines.current = [];
    staticLines.current = [];
    const muted = cssVar('--c-muted');
    for (const [p, title] of [
      [session.meta.prevClose, 'Fech. ant.'],
      [session.meta.prevHigh, 'Máx. ant.'],
      [session.meta.prevLow, 'Mín. ant.'],
    ] as const) {
      staticLines.current.push(
        s.candles.createPriceLine({
          price: p,
          color: muted,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title,
        }),
      );
    }
    if (session.position) {
      staticLines.current.push(
        s.candles.createPriceLine({
          price: session.position.avgPrice,
          color: cssVar('--c-text'),
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `Médio ${session.position.qty}`,
        }),
      );
    }
    for (const o of session.orders) {
      const field = o.type === 'limit' ? 'limit' : 'stop';
      const p = field === 'limit' ? o.limit : o.stop;
      if (p === undefined) continue;
      const color =
        o.role === 'stop' || (o.type !== 'limit' && o.reduceOnly)
          ? cssVar('--c-down')
          : o.role === 'target'
            ? cssVar('--c-up')
            : cssVar('--c-brand');
      const label =
        o.role === 'stop'
          ? 'Stop'
          : o.role === 'target'
            ? 'Alvo'
            : o.side === 'buy'
              ? 'Compra'
              : 'Venda';
      const line = s.candles.createPriceLine({
        price: p,
        color,
        lineWidth: 2,
        lineStyle: o.status === 'held' ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        title: `${label} ${o.qty - o.filled}`,
      });
      orderLines.current.push({ id: o.id, field, price: p, line });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordersKey, session.meta.id]);

  // arrastar stop/alvo/entrada direto no gráfico
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let drag: { o: OrderLine; price: number } | null = null;
    const yOf = (e: PointerEvent) => e.clientY - el.getBoundingClientRect().top;
    const onDown = (e: PointerEvent) => {
      const s = seriesRef.current;
      if (!s) return;
      const y = yOf(e);
      const hit = orderLines.current.find((l) => {
        const c = s.candles.priceToCoordinate(l.price);
        return c !== null && Math.abs(c - y) <= 6;
      });
      if (!hit) return;
      drag = { o: hit, price: hit.price };
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
      el.setPointerCapture(e.pointerId);
      el.style.cursor = 'ns-resize';
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      const s = seriesRef.current;
      if (!s) return;
      if (!drag) {
        const y = yOf(e);
        const near = orderLines.current.some((l) => {
          const c = s.candles.priceToCoordinate(l.price);
          return c !== null && Math.abs(c - y) <= 6;
        });
        el.style.cursor = near ? 'ns-resize' : '';
        return;
      }
      const p = s.candles.coordinateToPrice(yOf(e));
      if (p === null) return;
      drag.price = roundToTick(p, spec);
      drag.o.line.applyOptions({ price: drag.price });
    };
    const onUp = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      el.style.cursor = '';
      if (d.price !== d.o.price) {
        void request({ type: 'order.modify', id: d.o.id, [d.o.field]: d.price }).then((r) => {
          if (!r.ok) d.o.line.applyOptions({ price: d.o.price });
        });
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [spec, session.meta.id]);

  return (
    <section
      aria-label="Gráfico"
      className="flex min-h-0 flex-col rounded border border-line bg-panel"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div role="group" aria-label="Tempo gráfico" className="flex gap-1">
            {CHART_TFS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tf === t.id}
                aria-label={`${t.label}: ${t.candle}`}
                title={t.candle}
                onClick={() => setTf(t.id)}
                className={`rounded-[3px] px-2 py-0.5 text-xs ${tf === t.id ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted" aria-live="off">
            <span className="text-text">{tfInfo.candle}</span>
            {session.status !== 'ended' && (
              <>
                {' · '}vela fecha em{' '}
                <span className="tabular-nums text-text">
                  {countdown(candleCloseInSession(session, tf))}
                </span>
              </>
            )}
          </p>
        </div>
        <p className="flex gap-3 text-xs text-muted">
          <span className="text-warn">EMA 9</span>
          <span>EMA 20</span>
          {VWAP_TFS.has(tf) && <span className="text-brand">VWAP</span>}
          <span>Arraste stop e alvo no gráfico</span>
        </p>
      </header>
      <div ref={box} className="relative min-h-[320px] flex-1" />
    </section>
  );
}
