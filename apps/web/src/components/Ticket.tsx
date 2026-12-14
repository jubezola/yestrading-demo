import { DecimalInput } from './DecimalInput';
import { useEffect, useMemo } from 'react';
import { getInstrument, type PlaceOrderDto } from '@yestrading/shared';
import { atr } from '@yestrading/engine';
import type { LiveSessionState } from '../lib/connection';
import { money, num, pct, price as fmtPrice } from '../lib/format';
import { usePlan } from '../lib/plan';
import { useSettings } from '../lib/settings';
import {
  calcTicket,
  describeOrder,
  placeOrder,
  roundToTick,
  useTicket,
  type EntryType,
} from '../lib/ticket';

function PriceInput({
  label,
  value,
  onChange,
  step,
  decimals,
  id,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  step: number;
  decimals: number;
  id: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <DecimalInput
        id={id}
        value={value}
        decimals={decimals}
        onValue={onChange}
        data-step={step}
        className="w-full rounded border border-line bg-bg px-2 py-1 text-right text-text"
      />
    </div>
  );
}

/** Boleta "risco primeiro": o usuário informa o stop; a quantidade sai do risco%. */
export function Ticket({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  const { settings } = useSettings();
  const { plan } = usePlan();
  const t = useTicket();
  const m = session.market;
  const riskPct = t.riskPct ?? plan.riskPerTradePct;
  const closed = session.status !== 'open';

  // ATR(14) de 1 min para sugerir distâncias de stop
  const atr1m = useMemo(() => {
    const done = session.bars.slice(0, -1).map((b) => ({ h: b.high, l: b.low, c: b.close }));
    if (done.length < 3) return null;
    const a = atr(done, Math.min(14, done.length));
    const v = a[a.length - 1];
    return v === undefined || Number.isNaN(v) ? null : v;
  }, [session.bars]);

  // ao trocar de instrumento/sessão, limpa preços da boleta
  useEffect(() => {
    useTicket.getState().set({ entryPrice: null, stop: null, target: null, qtyOverride: null });
  }, [session.meta.id]);

  const calc = calcTicket({
    symbol: spec.symbol,
    accountCurrency: session.account.currency,
    equityMinor: session.account.equityMinor,
    freeMarginMinor: session.account.freeMarginMinor,
    riskPct,
    side: t.side,
    entryType: t.entryType,
    entryPrice: t.entryType === 'market' ? null : t.entryPrice,
    stop: t.stop,
    target: t.target,
    bid: m.bid,
    ask: m.ask,
    qtyOverride: t.qtyOverride,
  });
  const dir = t.side === 'buy' ? 1 : -1;
  const ref = calc.entryRef ?? m.last;

  const setStopAtr = (mult: number) => {
    if (atr1m === null) return;
    t.set({ stop: roundToTick(ref - dir * Math.max(spec.tickSize, atr1m * mult), spec) });
  };
  const setTargetR = (r: number) => {
    if (t.stop === null) return;
    t.set({ target: roundToTick(ref + dir * Math.abs(ref - t.stop) * r, spec) });
  };

  async function submit() {
    if (calc.error || calc.qty < 1 || t.stop === null || calc.entryRef === null) return;
    const target =
      t.target ?? roundToTick(calc.entryRef + dir * Math.abs(calc.entryRef - t.stop) * 2, spec);
    const order: PlaceOrderDto = {
      kind: 'bracket',
      side: t.side,
      qty: calc.qty,
      entryType: t.entryType,
      ...(t.entryType !== 'market' ? { entryPrice: calc.entryRef } : {}),
      stop: t.stop,
      target,
      tif: 'day',
    };
    const ok = await placeOrder(order, describeOrder(order, spec.priceDecimals), {
      confirm: settings.confirmOrders,
      plan,
    });
    if (ok) t.set({ qtyOverride: null });
  }

  const sideBtn = (s: 'buy' | 'sell', label: string) => (
    <button
      type="button"
      aria-pressed={t.side === s}
      onClick={() => t.set({ side: s, stop: null, target: null, qtyOverride: null })}
      className={`flex-1 rounded-[3px] py-1.5 text-sm font-semibold ${t.side === s ? (s === 'buy' ? 'bg-up text-bg' : 'bg-down text-bg') : 'text-muted hover:text-text'}`}
    >
      {label}
    </button>
  );

  const overRisk = t.qtyOverride !== null && calc.riskAccountMinor > calc.budgetMinor;

  return (
    <section aria-labelledby="ticket-h" className="rounded border border-line bg-panel">
      <header className="flex items-baseline justify-between border-b border-line px-3 py-1.5">
        <h2 id="ticket-h" className="text-sm font-semibold">
          Boleta
        </h2>
        <span className="text-xs text-muted">Bracket: entrada, stop e alvo</span>
      </header>
      <div className="space-y-2.5 p-3">
        <div role="group" aria-label="Lado" className="flex gap-1 rounded border border-line p-0.5">
          {sideBtn('buy', 'Compra')}
          {sideBtn('sell', 'Venda')}
        </div>
        <div role="group" aria-label="Tipo de entrada" className="flex gap-1 text-xs">
          {(['market', 'limit', 'stop'] as EntryType[]).map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={t.entryType === e}
              onClick={() =>
                t.set({
                  entryType: e,
                  entryPrice: e === 'market' ? null : (t.entryPrice ?? m.last),
                })
              }
              className={`flex-1 rounded-[3px] border px-2 py-1 ${t.entryType === e ? 'border-brand text-text' : 'border-line text-muted hover:text-text'}`}
            >
              {e === 'market' ? 'Mercado' : e === 'limit' ? 'Limite' : 'Stop'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {t.entryType === 'market' ? (
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">Entrada</span>
              <span className="py-1 text-right">{fmtPrice(ref, spec.priceDecimals)}</span>
            </div>
          ) : (
            <PriceInput
              id="t-entry"
              label="Entrada"
              value={t.entryPrice}
              onChange={(v) => t.set({ entryPrice: v })}
              step={spec.tickSize}
              decimals={spec.priceDecimals}
            />
          )}
          <PriceInput
            id="t-stop"
            label="Stop"
            value={t.stop}
            onChange={(v) => t.set({ stop: v })}
            step={spec.tickSize}
            decimals={spec.priceDecimals}
          />
          <PriceInput
            id="t-target"
            label="Alvo"
            value={t.target}
            onChange={(v) => t.set({ target: v })}
            step={spec.tickSize}
            decimals={spec.priceDecimals}
          />
        </div>
        <div className="flex flex-wrap gap-1 text-xs">
          <span className="self-center text-muted">Stop</span>
          {[1, 1.5, 2].map((k) => (
            <button
              key={k}
              type="button"
              disabled={atr1m === null}
              onClick={() => setStopAtr(k)}
              className="rounded border border-line px-1.5 py-0.5 text-muted hover:text-text disabled:opacity-40"
              title={atr1m === null ? 'ATR disponível após alguns minutos' : undefined}
            >
              {num(k, 1)} ATR
            </button>
          ))}
          <span className="ml-2 self-center text-muted">Alvo</span>
          {[1, 2, 3].map((r) => (
            <button
              key={r}
              type="button"
              disabled={t.stop === null}
              onClick={() => setTargetR(r)}
              className="rounded border border-line px-1.5 py-0.5 text-muted hover:text-text disabled:opacity-40"
            >
              {r}R
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-0.5">
            <label htmlFor="t-risk" className="text-xs text-muted">
              Risco por trade (%)
            </label>
            <DecimalInput
              id="t-risk"
              value={Number((riskPct * 100).toFixed(3))}
              onValue={(v) =>
                t.set({ riskPct: v === null ? null : Math.min(0.05, Math.max(0.0005, v / 100)) })
              }
              className="rounded border border-line bg-bg px-2 py-1 text-right text-text"
            />
          </div>
          <div className="flex flex-col gap-0.5">
            <label htmlFor="t-qty" className="text-xs text-muted">
              Quantidade ({spec.unitLabel})
            </label>
            <input
              id="t-qty"
              type="number"
              min={1}
              value={calc.qty || ''}
              placeholder="pelo risco"
              onChange={(e) =>
                t.set({
                  qtyOverride:
                    e.target.value === '' ? null : Math.max(1, Math.floor(Number(e.target.value))),
                })
              }
              className={`rounded border bg-bg px-2 py-1 text-right text-text ${overRisk ? 'border-down' : 'border-line'}`}
            />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 rounded bg-raised px-2.5 py-2 text-xs">
          <dt className="text-muted">Risco</dt>
          <dd className={`text-right ${overRisk ? 'text-down' : ''}`}>
            {calc.qty > 0 ? money(calc.riskAccountMinor, session.account.currency) : '—'}
            <span className="text-muted">
              {' '}
              de {money(calc.budgetMinor, session.account.currency)}
            </span>
          </dd>
          <dt className="text-muted">R:R</dt>
          <dd className="text-right">{calc.rr !== null ? `1:${num(calc.rr, 2)}` : '—'}</dd>
          <dt className="text-muted">Margem</dt>
          <dd className="text-right">
            {calc.qty > 0 ? money(calc.marginAccountMinor, session.account.currency) : '—'}
          </dd>
          <dt className="text-muted">Acerto p/ empatar</dt>
          <dd className="text-right">{calc.rr !== null ? pct(1 / (1 + calc.rr), 0) : '—'}</dd>
        </dl>
        {(calc.error || overRisk) && (
          <p role="alert" className="text-xs text-down">
            {calc.error ?? 'Quantidade manual acima do risco definido.'}
          </p>
        )}
        <button
          type="button"
          disabled={closed || !!calc.error || calc.qty < 1}
          onClick={() => void submit()}
          className={`w-full rounded py-2 text-sm font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-40 ${t.side === 'buy' ? 'bg-up' : 'bg-down'}`}
        >
          {closed
            ? 'Pregão fechado para novas entradas'
            : `Enviar bracket de ${t.side === 'buy' ? 'compra' : 'venda'}${calc.qty > 0 ? ` (${calc.qty})` : ''}`}
        </button>
        {calc.limitedByMargin && !calc.error && (
          <p className="text-xs text-warn">
            Quantidade limitada pela margem livre: o risco fica abaixo do orçamento.
          </p>
        )}
        {!t.target && t.stop !== null && (
          <p className="text-xs text-muted">Sem alvo definido, o bracket usa 2R.</p>
        )}
      </div>
    </section>
  );
}
