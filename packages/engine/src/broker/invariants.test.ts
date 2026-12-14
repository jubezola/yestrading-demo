import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SimSession } from './session';
import type { Command, SessionConfig } from './types';

/** Passo aleatório: avança alguns segundos e aplica um comando relativo ao preço atual. */
const actionArb = fc.record({
  wait: fc.integer({ min: 1, max: 900 }),
  kind: fc.constantFrom(
    'bracket',
    'market',
    'limit',
    'stop',
    'trailing',
    'cancel',
    'flatten',
    'modify',
    'oco',
  ),
  buy: fc.boolean(),
  qty: fc.integer({ min: 1, max: 6 }),
  a: fc.integer({ min: 2, max: 80 }),
  b: fc.integer({ min: 2, max: 160 }),
  pick: fc.nat(),
});

type Action = typeof actionArb extends fc.Arbitrary<infer T> ? T : never;

function toCommand(s: SimSession, x: Action): Command {
  const last = s.last;
  const side = x.buy ? 'buy' : 'sell';
  const dir = x.buy ? 1 : -1;
  const active = s.snapshot().orders;
  switch (x.kind) {
    case 'bracket':
      return {
        type: 'bracket',
        bracket: {
          side,
          qty: x.qty,
          entry: { type: 'market' },
          stop: last - dir * x.a,
          target: last + dir * x.b,
        },
      };
    case 'market':
      return { type: 'place', order: { side, type: 'market', qty: x.qty } };
    case 'limit':
      return { type: 'place', order: { side, type: 'limit', qty: x.qty, limit: last - dir * x.a } };
    case 'stop':
      return { type: 'place', order: { side, type: 'stop', qty: x.qty, stop: last + dir * x.a } };
    case 'trailing':
      return {
        type: 'place',
        order: { side, type: 'trailing_stop', qty: x.qty, trail: { mode: 'ticks', distance: x.a } },
      };
    case 'oco':
      return {
        type: 'oco',
        legs: [
          { side: 'buy', type: 'stop', qty: x.qty, stop: last + x.a },
          { side: 'sell', type: 'stop', qty: x.qty, stop: last - x.a },
        ],
      };
    case 'cancel':
      return active.length
        ? { type: 'cancel', id: active[x.pick % active.length]!.id }
        : { type: 'cancel_all' };
    case 'modify': {
      const o = active[x.pick % Math.max(1, active.length)];
      if (!o) return { type: 'cancel_all' };
      if (o.limit !== undefined)
        return { type: 'modify', id: o.id, limit: Math.max(1, o.limit + (x.buy ? 1 : -1)) };
      return { type: 'modify', id: o.id, stop: Math.max(1, (o.stop ?? last) + (x.buy ? 1 : -1)) };
    }
    default:
      return { type: 'flatten' };
  }
}

function checkInvariants(s: SimSession) {
  const cur = s.config.accountCurrency;
  // 1. todo lançamento fecha em zero em cada moeda
  for (const e of s.ledger.entries) {
    const sums = new Map<string, number>();
    for (const p of e.postings) sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount);
    for (const v of sums.values()) expect(v).toBe(0);
  }
  // 2. saldo incremental = soma dos lançamentos
  expect(s.ledger.balance('cash', cur)).toBe(s.ledger.recomputeBalance('cash', cur));
  // 3. caixa = abertura + líquido dos trades + créditos de proteção de saldo negativo
  const protection = -s.ledger.balance('protection', cur);
  const open = s.currentTrade();
  const tradesNet =
    s.trades.reduce((a, t) => a + t.netAccountMinor, 0) + (open?.netAccountMinor ?? 0);
  expect(s.ledger.balance('cash', cur) - s.config.openingBalanceMinor - protection).toBe(tradesNet);
  // 4. posição = soma das execuções
  const fromFills = s.fills.reduce((a, f) => a + (f.side === 'buy' ? f.qty : -f.qty), 0);
  expect(s.snapshot().position?.qty ?? 0).toBe(fromFills);
  // 5. trades fechados saem por inteiro
  for (const t of s.trades) expect(t.exitQty).toBe(t.entryQty);
  // 6. custos e bruto em unidades mínimas inteiras
  for (const t of s.trades) {
    expect(Number.isInteger(t.grossMinor)).toBe(true);
    expect(Number.isInteger(t.costsMinor)).toBe(true);
  }
}

const CONFIGS: SessionConfig[] = [
  { seed: '', symbol: 'WINSIM', accountCurrency: 'BRL', openingBalanceMinor: 20_000_00 },
  { seed: '', symbol: 'LISSIM', accountCurrency: 'EUR', openingBalanceMinor: 10_000_00 },
  { seed: '', symbol: 'MESSIM', accountCurrency: 'BRL', openingBalanceMinor: 20_000_00 },
  // conta pequena em CFD para exercitar close-out e proteção de saldo negativo
  { seed: '', symbol: 'IDXCFD', accountCurrency: 'EUR', openingBalanceMinor: 1_500_00 },
];

describe('invariantes da corretora (propriedade)', () => {
  for (const base of CONFIGS) {
    it(`${base.symbol}: ledger conservado, posição consistente e replay determinístico`, () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 8 }),
          fc.array(actionArb, { minLength: 1, maxLength: 25 }),
          (seed, actions) => {
            const cfg = {
              ...base,
              seed,
              risk: {
                maxDailyLossPct: null,
                maxDailyLossR: null,
                maxWeeklyLossPct: null,
                pauseAfterConsecutiveLosses: null,
                maxTradesPerDay: null,
              },
            };
            const s = new SimSession(cfg);
            for (const x of actions) {
              s.advance(x.wait);
              if (s.status === 'ended') break;
              s.apply(toCommand(s, x));
              if (s.spec.kind === 'cfd')
                expect(s.ledger.balance('cash', cfg.accountCurrency)).toBeGreaterThanOrEqual(0);
            }
            s.drainEvents();
            checkInvariants(s);
            // determinismo: reconstruir pelo log de comandos dá exatamente o mesmo estado
            const r = SimSession.replay(cfg, s.commandLog, s.step);
            expect(r.snapshot()).toEqual(s.snapshot());
            expect(r.fills).toEqual(s.fills);
            expect(r.ledger.entries).toEqual(s.ledger.entries);
          },
        ),
        { numRuns: 12 },
      );
    }, 60_000);
  }

  it('fim do pregão: tudo zerado e invariantes mantidas', () => {
    const s = new SimSession({
      seed: 'fim',
      symbol: 'WINSIM',
      accountCurrency: 'BRL',
      openingBalanceMinor: 20_000_00,
    });
    s.advance(600);
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 2 } });
    s.advance(s.day.totalSteps);
    expect(s.status).toBe('ended');
    expect(s.snapshot().position).toBeNull();
    checkInvariants(s);
  });
});
