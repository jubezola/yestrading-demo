import { useEffect, useMemo, useState } from 'react';
import {
  VENUES,
  getInstrument,
  ticksToPriceFor,
  zonedDate,
  zonedTimeToEpoch,
  type BarDto,
  type HistoryDto,
} from '@yestrading/shared';
import {
  buildBars,
  flattenStep,
  generateDay,
  syntheticHistory,
  type Bar,
} from '@yestrading/engine';
import type { LiveSessionState } from '../lib/connection';
import { Chart } from './Chart';
import { MarketFocus, useMarketFocus } from './MarketFocus';
import { TimeframeStack } from './TimeframeStack';

const SPEEDS = [1, 10, 60] as const;
/** A demonstração começa 1 h depois da abertura, para já haver velas no gráfico. */
const START_STEP = 3600;
const TICK_MS = 250;

/**
 * Prévia sem servidor (Vercel): o motor do simulador roda no navegador e mostra o mercado de
 * foco, o gráfico 1D/4H/15m/5m/1m e o stack de tempos num pregão sintético. Sem ordens, diário
 * nem coach: isso precisa do servidor.
 */
export function DemoScreen() {
  const focusState = useMarketFocus();
  const [chosen, setChosen] = useState<string | null>(null);
  const symbol = chosen ?? focusState.focus?.symbol ?? 'WINSIM';
  return (
    <main className="mx-auto grid max-w-[1800px] gap-3 px-3 py-3 lg:px-4">
      <p className="rounded border border-warn/60 px-3 py-2 text-sm">
        <strong>Demonstração sem servidor.</strong> O pregão sintético roda no seu navegador para
        mostrar o mercado de foco e o stack de tempos. Ordens, diário, coach e contas precisam do
        servidor: rode <code className="rounded bg-raised px-1">pnpm dev</code> na pasta do projeto.
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <MarketFocus state={focusState} selected={symbol} onUse={setChosen} />
      </div>
      <DemoMarket key={symbol} symbol={symbol} />
    </main>
  );
}

function DemoMarket({ symbol }: { symbol: string }) {
  const spec = getInstrument(symbol);
  const venue = VENUES[spec.venue];
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(10);
  const [paused, setPaused] = useState(false);
  const [nowMs] = useState(() => Date.now());

  const base = useMemo(() => {
    const date = zonedDate(nowMs, venue.timeZone);
    const day = generateDay(date, spec, venue);
    const openEpochMs = zonedTimeToEpoch(date, venue.open, venue.timeZone);
    const px = (t: number) => ticksToPriceFor(t, spec);
    const conv = (bars: readonly Bar[]): BarDto[] =>
      bars.map((b) => ({
        time: b.t,
        open: px(b.o),
        high: px(b.h),
        low: px(b.l),
        close: px(b.c),
        volume: b.v,
      }));
    const h = syntheticHistory(day, spec, venue, date);
    const history: HistoryDto = {
      source: h.source,
      bars: {
        '1D': conv(h.bars['1D']),
        '4H': conv(h.bars['4H']),
        '15m': conv(h.bars['15m']),
        '5m': conv(h.bars['5m']),
      },
    };
    return { date, day, openEpochMs, history, px };
  }, [spec, venue, nowMs]);

  const [step, setStep] = useState(() => Math.min(START_STEP, base.day.totalSteps - 1));
  const ended = step >= base.day.totalSteps - 1;
  useEffect(() => {
    if (paused || ended) return;
    const id = setInterval(
      () =>
        setStep((s) => Math.min(base.day.totalSteps - 1, s + Math.round((speed * TICK_MS) / 1000))),
      TICK_MS,
    );
    return () => clearInterval(id);
  }, [paused, ended, speed, base.day.totalSteps]);

  // as barras de 1 min só mudam quando o minuto (ou o preço dentro dele) muda
  const bars = useMemo(
    () =>
      buildBars(base.day, 60, step).map((b): BarDto => ({
        time: Math.floor(base.openEpochMs / 1000) + b.t,
        open: base.px(b.o),
        high: base.px(b.h),
        low: base.px(b.l),
        close: base.px(b.c),
        volume: b.v,
      })),
    [base, step],
  );

  const last = base.px(base.day.last[step]!);
  const half = (base.day.spread[step] ?? 1) * spec.tickSize;
  const session: LiveSessionState = {
    meta: {
      id: `demo-${symbol}-${base.date}`,
      seed: base.date,
      accountId: 'demo',
      accountCurrency: spec.currency,
      symbol,
      venueId: venue.id,
      openEpochMs: base.openEpochMs,
      totalSteps: base.day.totalSteps,
      flattenStep: flattenStep(venue),
      calendar: [],
      prevClose: base.px(base.day.prevClose),
      prevHigh: base.px(base.day.prevHigh),
      prevLow: base.px(base.day.prevLow),
      mode: 'treino',
      scenario: 'auto',
      replay: null,
    },
    speed,
    paused,
    status: ended ? 'ended' : 'open',
    bars,
    history: base.history,
    market: {
      step,
      time: base.openEpochMs + step * 1000,
      last,
      bid: last,
      ask: Number((last + half).toFixed(spec.priceDecimals)),
      bids: [],
      asks: [],
    },
    orders: [],
    position: null,
    account: {
      currency: spec.currency,
      openingMinor: 0,
      cashMinor: 0,
      equityMinor: 0,
      dailyPnlMinor: 0,
      marginUsedMinor: 0,
      freeMarginMinor: 0,
      marginLevel: null,
    },
    risk: {
      status: 'ok',
      reason: null,
      pausedUntil: null,
      tradesToday: 0,
      consecutiveLosses: 0,
      dailyR: 0,
    },
    trades: [],
    fills: [],
    signals: [],
  };

  const clock = new Intl.DateTimeFormat('pt-BR', {
    timeZone: venue.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(session.market.time);

  return (
    <section aria-label="Pregão de demonstração" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-line bg-panel px-3 py-2">
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-lg font-semibold">{symbol}</span>
          <span className="tabular-nums">{last.toLocaleString('pt-BR')}</span>
          <span className="text-sm text-muted">
            {venue.name} <span className="tabular-nums text-text">{clock}</span>
          </span>
          <span className="text-sm text-muted">Código do dia {base.date}</span>
        </p>
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Velocidade"
            className="flex rounded border border-line p-0.5"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={speed === s}
                onClick={() => setSpeed(s)}
                className={`rounded-[3px] px-2.5 py-0.5 text-sm ${speed === s ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
              >
                {s}x
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={ended}
            onClick={() => setPaused((p) => !p)}
            className="rounded border border-line px-3 py-1 text-sm disabled:opacity-40"
          >
            {ended ? 'Pregão encerrado' : paused ? 'Continuar' : 'Pausar'}
          </button>
        </div>
      </div>
      <div className="grid gap-3 xl:h-[calc(100vh-200px)] xl:min-h-[520px] xl:grid-cols-[minmax(0,1fr)_340px]">
        <Chart session={session} />
        <div className="flex min-h-0 flex-col gap-3">
          <TimeframeStack session={session} />
          <p className="rounded border border-line bg-panel px-3 py-2 text-xs text-muted">
            Clique num tempo do stack para abrir ele no gráfico. A direção vem do 1D e do 4H; o 15m
            mostra o setup e o 5m o gatilho. Nenhuma decisão sai de um tempo só.
          </p>
        </div>
      </div>
    </section>
  );
}
