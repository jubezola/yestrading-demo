import { useMemo, useState } from 'react';
import { getInstrument, type PlaceOrderDto } from '@yestrading/shared';
import type { LiveSessionState } from '../lib/connection';
import { request } from '../lib/connection';
import { price as fmtPrice } from '../lib/format';
import { usePlan } from '../lib/plan';
import { useSettings } from '../lib/settings';
import { describeOrder, placeOrder, roundToTick, useTicket, warnNoStop } from '../lib/ticket';

const ROWS = 21;

/**
 * Escada de preços (estilo Super DOM). Clique na coluna de compra/venda para enviar ordem limite
 * (ou stop, se o preço estiver do outro lado do mercado). Com "anexar stop e alvo", vira bracket
 * usando as distâncias definidas na boleta.
 */
export function Dom({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  const { settings } = useSettings();
  const { plan } = usePlan();
  const t = useTicket();
  const [center, setCenter] = useState<number | null>(null);
  const m = session.market;
  const mid = center ?? m.last;
  const closed = session.status !== 'open';

  const rows = useMemo(() => {
    const c = roundToTick(mid, spec);
    const half = Math.floor(ROWS / 2);
    return Array.from({ length: ROWS }, (_, i) =>
      roundToTick(c + (half - i) * spec.tickSize, spec),
    );
  }, [mid, spec]);

  const sizeAt = (levels: { price: number; size: number }[], p: number) =>
    levels.find((l) => Math.abs(l.price - p) < spec.tickSize / 2)?.size;
  const ordersAt = (p: number) =>
    session.orders.filter(
      (o) =>
        Math.abs((o.type === 'limit' ? (o.limit ?? NaN) : (o.stop ?? NaN)) - p) < spec.tickSize / 2,
    );

  const stopDist =
    t.stop !== null && t.entryPrice !== null
      ? Math.abs(t.entryPrice - t.stop)
      : t.stop !== null
        ? Math.abs(m.last - t.stop)
        : null;
  const targetDist = t.target !== null ? Math.abs((t.entryPrice ?? m.last) - t.target) : null;

  async function clickAt(side: 'buy' | 'sell', p: number) {
    if (closed) return;
    const qty = Math.max(1, t.domQty);
    const isLimit = side === 'buy' ? p <= m.ask : p >= m.bid;
    const entryType = isLimit ? 'limit' : 'stop';
    let order: PlaceOrderDto;
    if (t.attachBracket) {
      if (stopDist === null || stopDist <= 0) {
        warnNoStop();
        return;
      }
      const dir = side === 'buy' ? 1 : -1;
      const tgt = targetDist && targetDist > 0 ? targetDist : stopDist * 2;
      order = {
        kind: 'bracket',
        side,
        qty,
        entryType,
        entryPrice: p,
        stop: roundToTick(p - dir * stopDist, spec),
        target: roundToTick(p + dir * tgt, spec),
        tif: 'day',
      };
    } else {
      order = {
        kind: 'single',
        side,
        type: entryType,
        qty,
        ...(isLimit ? { limit: p } : { stop: p }),
        tif: 'day',
      };
    }
    await placeOrder(order, describeOrder(order, spec.priceDecimals), {
      confirm: settings.confirmOrders,
      plan,
    });
  }

  const maxSize = Math.max(1, ...m.bids.map((l) => l.size), ...m.asks.map((l) => l.size));

  return (
    <section
      aria-labelledby="dom-h"
      className="flex min-h-0 flex-col rounded border border-line bg-panel"
    >
      <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <h2 id="dom-h" className="text-sm font-semibold">
          DOM
        </h2>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1 text-muted">
            Qtd
            <input
              type="number"
              min={1}
              value={t.domQty}
              onChange={(e) =>
                t.set({ domQty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })
              }
              className="w-14 rounded border border-line bg-bg px-1 py-0.5 text-right text-text"
            />
          </label>
          <button
            type="button"
            onClick={() => setCenter(null)}
            className="rounded border border-line px-1.5 py-0.5 text-muted hover:text-text"
            title="Centralizar no último preço"
          >
            Centralizar
          </button>
        </div>
      </header>
      <label className="flex items-center gap-2 border-b border-line px-3 py-1 text-xs text-muted">
        <input
          type="checkbox"
          checked={t.attachBracket}
          onChange={(e) => t.set({ attachBracket: e.target.checked })}
        />
        Anexar stop e alvo da boleta
      </label>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onWheel={(e) =>
          setCenter(
            roundToTick((center ?? m.last) + (e.deltaY > 0 ? -1 : 1) * spec.tickSize * 2, spec),
          )
        }
      >
        <table className="w-full table-fixed text-xs">
          <thead className="sticky top-0 bg-panel text-muted">
            <tr>
              <th scope="col" className="w-[22%] py-1 font-normal">
                Compra
              </th>
              <th scope="col" className="w-[18%] py-1 text-right font-normal">
                Bid
              </th>
              <th scope="col" className="w-[20%] py-1 text-center font-normal">
                Preço
              </th>
              <th scope="col" className="w-[18%] py-1 font-normal">
                Ask
              </th>
              <th scope="col" className="w-[22%] py-1 font-normal">
                Venda
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const bid = sizeAt(m.bids, p);
              const ask = sizeAt(m.asks, p);
              const isLast = Math.abs(p - m.last) < spec.tickSize / 2;
              const mine = ordersAt(p);
              const buys = mine.filter((o) => o.side === 'buy');
              const sells = mine.filter((o) => o.side === 'sell');
              const chip = (os: typeof mine) =>
                os.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    title={`Cancelar ${o.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void request({ type: 'order.cancel', id: o.id });
                    }}
                    className="mr-0.5 rounded-[2px] bg-raised px-1 text-text hover:outline hover:outline-1 hover:outline-down"
                  >
                    {o.role === 'stop' ? 'S' : o.role === 'target' ? 'A' : ''}
                    {o.qty - o.filled}×
                  </button>
                ));
              return (
                <tr key={p} className={isLast ? 'bg-raised' : ''}>
                  <td className="relative h-6">
                    <button
                      type="button"
                      disabled={closed}
                      onClick={() => void clickAt('buy', p)}
                      aria-label={`Comprar a ${fmtPrice(p, spec.priceDecimals)}`}
                      className="absolute inset-0 hover:bg-up/20 disabled:cursor-not-allowed"
                    />
                    <span className="pointer-events-none relative flex h-6 items-center px-1 [&>button]:pointer-events-auto">
                      {chip(buys)}
                    </span>
                  </td>
                  <td className="relative px-1 text-right">
                    {bid !== undefined && (
                      <span
                        aria-hidden
                        className="absolute inset-y-0.5 right-0 bg-up/15"
                        style={{ width: `${(bid / maxSize) * 100}%` }}
                      />
                    )}
                    <span className="relative">{bid ?? ''}</span>
                  </td>
                  <td
                    className={`text-center ${isLast ? 'font-semibold text-text' : 'text-muted'}`}
                  >
                    {fmtPrice(p, spec.priceDecimals)}
                  </td>
                  <td className="relative px-1">
                    {ask !== undefined && (
                      <span
                        aria-hidden
                        className="absolute inset-y-0.5 left-0 bg-down/15"
                        style={{ width: `${(ask / maxSize) * 100}%` }}
                      />
                    )}
                    <span className="relative">{ask ?? ''}</span>
                  </td>
                  <td className="relative h-6">
                    <button
                      type="button"
                      disabled={closed}
                      onClick={() => void clickAt('sell', p)}
                      aria-label={`Vender a ${fmtPrice(p, spec.priceDecimals)}`}
                      className="absolute inset-0 hover:bg-down/20 disabled:cursor-not-allowed"
                    />
                    <span className="pointer-events-none relative flex h-6 items-center px-1 [&>button]:pointer-events-auto">
                      {chip(sells)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
