import { describe, expect, it } from 'vitest';
import { SimSession, generateDay, type SessionConfig } from '@yestrading/engine';
import { VENUES, getInstrument } from '@yestrading/shared';
import { makeDay, ramp } from '../../engine/src/test-utils';
import { marketContextAt } from './context';
import { traceSession } from './trace';
import { runCounterfactual, type CounterfactualTrade } from './counterfactual';

const WIN: SessionConfig = {
  seed: 't',
  symbol: 'WINSIM',
  accountCurrency: 'BRL',
  openingBalanceMinor: 20_000_00,
};
const spec = getInstrument('WINSIM');

describe('contexto de mercado', () => {
  it('não olha o futuro: mudar o preço depois do instante não muda o contexto', () => {
    const day = generateDay('ctx-seed', spec, VENUES[spec.venue]);
    const step = 3600;
    const a = marketContextAt(day, spec, step);
    const changed = { ...day, last: Int32Array.from(day.last) };
    for (let s = step + 1; s < changed.last.length; s++) changed.last[s] = changed.last[s]! + 500;
    expect(marketContextAt(changed, spec, step)).toEqual(a);
  });

  it('rampa de alta: tendência de alta, acima da VWAP, manhã', () => {
    // 40 minutos subindo 1 tick a cada 6 s
    const prices = Array.from({ length: 2400 }, (_, i) => 26_000 + Math.floor(i / 6));
    const ctx = marketContextAt(makeDay('WINSIM', prices), spec, 2399);
    expect(ctx.trend).toBe('alta');
    expect(ctx.aboveVwap).toBe(true);
    expect(ctx.timeBucket).toBe('manhã');
    expect(ctx.price).toBe(26_399 * 5);
    expect(ctx.time).toBe('09:39');
    expect(ctx.atr).not.toBeNull();
  });

  it('próximo evento do calendário em minutos', () => {
    const day = { ...makeDay('WINSIM', new Array(1200).fill(26_000)) };
    day.calendar = [{ step: 900, time: '09:15', name: 'Evento (fictício)', impact: 'high' }];
    const ctx = marketContextAt(day, spec, 600);
    expect(ctx.nextEvent).toEqual({ name: 'Evento (fictício)', time: '09:15', minutes: 5 });
  });
});

describe('rastreio por replay', () => {
  it('detecta stop afastado e stop removido com a posição aberta', () => {
    const day = makeDay('WINSIM', new Array(200).fill(26_000));
    const s = new SimSession(WIN, { day });
    expect(
      s.apply({
        type: 'bracket',
        bracket: { side: 'buy', qty: 1, entry: { type: 'market' }, stop: 25_980, target: 26_040 },
      }).ok,
    ).toBe(true);
    s.advance(5);
    const stop = [...s.orders.values()].find((o) => o.role === 'stop')!;
    expect(s.apply({ type: 'modify', id: stop.id, stop: 25_970 }).ok).toBe(true);
    s.advance(5);
    expect(s.apply({ type: 'modify', id: stop.id, stop: 25_990 }).ok).toBe(true);
    s.advance(5);
    expect(s.apply({ type: 'cancel', id: stop.id }).ok).toBe(true);
    s.advance(5);

    const tr = traceSession(WIN, s.commandLog, s.step, { day });
    const t = tr.trades.get('T1')!;
    expect(t.stopChanges).toEqual([
      { step: 5, from: 25_980, to: 25_970, away: true, removed: false },
      { step: 10, from: 25_970, to: 25_990, away: false, removed: false },
      { step: 15, from: 25_990, to: null, away: true, removed: true },
    ]);
    // o replay reconstrói o mesmo estado
    expect(tr.sim.snapshot().position?.qty).toBe(s.snapshot().position?.qty);
  });

  it('detecta aumento de posição no prejuízo (preço médio em perdedor)', () => {
    const prices = [26_000, ...ramp(26_000, 25_990, 10), ...new Array(30).fill(25_990)];
    const day = makeDay('WINSIM', prices);
    const s = new SimSession(WIN, { day });
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
    s.advance(10);
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 2 } });
    s.advance(5);
    const t = traceSession(WIN, s.commandLog, s.step, { day }).trades.get('T1')!;
    expect(t.firstQty).toBe(1);
    expect(t.adds).toHaveLength(1);
    expect(t.adds[0]).toMatchObject({ qty: 2, underwater: true });
  });
});

describe('contrafactuais sobre o caminho real', () => {
  // ticks de 5 pts, R$1,00 por tick por contrato
  const path = [
    26_000, 26_010, 26_020, 26_030, 26_025, 26_015, 26_000, 25_990, 25_982, 25_970, 25_960,
  ];
  const day = makeDay('WINSIM', path);
  const trade: CounterfactualTrade = {
    symbol: 'WINSIM',
    direction: 'long',
    openStep: 0,
    closeStep: 10,
    entryQty: 2,
    avgEntry: 130_000,
    avgExit: 129_800,
    initialStop: 129_900,
    initialTarget: 130_200,
    costsAccountMinor: 4_00,
    netAccountMinor: -84_00,
    riskAccountMinor: 40_00,
    r: -2.1,
    accountCurrency: 'BRL',
  };

  it('stop e alvo iniciais: stop executa no primeiro preço além dele (gap)', () => {
    const r = runCounterfactual(day, spec, trade, { kind: 'original_bracket' });
    expect(r.applicable).toBe(true);
    expect(r.exitReason).toBe('stop');
    expect(r.exitPrice).toBe(129_850); // 25.970 ticks, abaixo do stop 129.900
    expect(r.points).toBe(-150);
    // −30 ticks × 2 × R$1 = −R$60; menos R$4 de custos
    expect(r.netAccountMinor).toBe(-64_00);
    expect(r.r).toBe(-1.6);
    expect(r.deltaAccountMinor).toBe(20_00);
    expect(r.deltaR).toBe(0.5);
  });

  it('alvo no R:R do plano: 1,5R a partir do stop inicial', () => {
    const r = runCounterfactual(day, spec, trade, { kind: 'plan_target', minRR: 1.5 });
    expect(r.exitReason).toBe('alvo');
    expect(r.target).toBe(130_150);
    expect(r.exitPrice).toBe(130_150);
    expect(r.exitTime).toBe('09:00');
    expect(r.netAccountMinor).toBe(56_00);
    expect(r.r).toBe(1.4);
  });

  it('sem stop inicial, o alvo do plano não se aplica', () => {
    const r = runCounterfactual(
      day,
      spec,
      { ...trade, initialStop: null, riskAccountMinor: null, r: null },
      {
        kind: 'plan_target',
        minRR: 1.5,
      },
    );
    expect(r.applicable).toBe(false);
    expect(r.note).toMatch(/stop/);
  });

  it('saída por horário', () => {
    const long = makeDay('WINSIM', [26_000, ...ramp(26_000, 26_100, 200)]);
    const r = runCounterfactual(
      long,
      spec,
      { ...trade, initialStop: null },
      { kind: 'exit_at', time: '09:02' },
    );
    expect(r.exitReason).toBe('horário');
    expect(r.exitTime).toBe('09:02');
    expect(r.exitPrice).toBe(long.last[120]! * 5);
  });

  it('trailing por ATR protege o ganho', () => {
    const up = Array.from(
      { length: 1500 },
      (_, i) => 26_000 + (i % 120 < 60 ? i % 60 : 60 - (i % 60)),
    );
    const rally = [
      ...up,
      ...ramp(up.at(-1)!, up.at(-1)! + 300, 600),
      ...ramp(up.at(-1)! + 300, up.at(-1)! - 100, 600),
    ];
    const d = makeDay('WINSIM', rally);
    const openStep = 1500;
    const t = {
      ...trade,
      openStep,
      avgEntry: rally[openStep]! * 5,
      initialStop: null,
      riskAccountMinor: 100_00,
      r: 0,
    };
    const r = runCounterfactual(d, spec, t, { kind: 'atr_trail', mult: 2 });
    expect(r.applicable).toBe(true);
    expect(r.exitReason).toBe('trailing');
    expect(r.netAccountMinor!).toBeGreaterThan(0);
  });
});
