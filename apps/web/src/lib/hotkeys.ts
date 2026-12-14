import { useEffect } from 'react';
import { getInstrument } from '@yestrading/shared';
import { request, useConnection } from './connection';
import { askConfirm } from './confirm';
import { usePlan } from './plan';
import { useSettings } from './settings';
import {
  calcTicket,
  describeOrder,
  placeOrder,
  roundToTick,
  useTicket,
  warnNoStop,
} from './ticket';

/**
 * Atalhos configuráveis: comprar/vender a mercado com o bracket da boleta, zerar, cancelar tudo.
 * Ignorados enquanto o foco está num campo de texto.
 */
export function useHotkeys() {
  const { settings } = useSettings();
  const { plan } = usePlan();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'SELECT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable)
      )
        return;
      if (document.querySelector('dialog[open]')) return;
      const s = useConnection.getState().session;
      if (!s || s.status === 'ended') return;
      const key = e.key.toLowerCase();
      const hk = settings.hotkeys;
      const confirm = settings.confirmOrders;
      if (key === hk.flatten) {
        e.preventDefault();
        void (async () => {
          if (confirm && !(await askConfirm('Zerar a posição a mercado?'))) return;
          await request({ type: 'position.flatten' });
        })();
      } else if (key === hk.cancelAll) {
        e.preventDefault();
        void (async () => {
          if (confirm && !(await askConfirm('Cancelar todas as ordens?'))) return;
          await request({ type: 'orders.cancelAll' });
        })();
      } else if (key === hk.buy || key === hk.sell) {
        e.preventDefault();
        const side: 'buy' | 'sell' = key === hk.buy ? 'buy' : 'sell';
        const t = useTicket.getState();
        const spec = getInstrument(s.meta.symbol);
        const ref = side === 'buy' ? s.market.ask : s.market.bid;
        const base = t.entryPrice ?? s.market.last;
        const dist = t.stop !== null ? Math.abs(base - t.stop) : null;
        if (!dist) {
          warnNoStop();
          return;
        }
        const tgt = t.target !== null ? Math.abs(t.target - base) : dist * 2;
        const dir = side === 'buy' ? 1 : -1;
        const stop = roundToTick(ref - dir * dist, spec);
        // mesmo tamanho que a boleta calcularia: risco% sobre o patrimônio
        const calc = calcTicket({
          symbol: spec.symbol,
          accountCurrency: s.account.currency,
          equityMinor: s.account.equityMinor,
          freeMarginMinor: s.account.freeMarginMinor,
          riskPct: t.riskPct ?? plan.riskPerTradePct,
          side,
          entryType: 'market',
          entryPrice: null,
          stop,
          target: null,
          bid: s.market.bid,
          ask: s.market.ask,
          qtyOverride: null,
        });
        if (calc.qty < 1) {
          warnNoStop();
          return;
        }
        const order = {
          kind: 'bracket' as const,
          side,
          qty: calc.qty,
          entryType: 'market' as const,
          stop,
          target: roundToTick(ref + dir * tgt, spec),
          tif: 'day' as const,
        };
        void placeOrder(order, describeOrder(order, spec.priceDecimals), { confirm, plan });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings, plan]);
}
