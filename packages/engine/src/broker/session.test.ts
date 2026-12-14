import { describe, expect, it } from 'vitest';
import { SimSession } from './session';
import type { SessionConfig } from './types';
import { makeDay, ramp } from '../test-utils';

const WIN: SessionConfig = {
  seed: 't',
  symbol: 'WINSIM',
  accountCurrency: 'BRL',
  openingBalanceMinor: 20_000_00,
};

function cash(s: SimSession) {
  return s.ledger.balance('cash', s.config.accountCurrency);
}

describe('aceite da Fase 1: WINSIM com bracket', () => {
  // 130.000 = 26.000 ticks de 5 pts. Stop de 300 pts (60 ticks), alvo de 600 pts (120 ticks).
  const up = [26_000, ...ramp(26_000, 26_125, 40), ...new Array(20).fill(26_125)];

  it('alvo: P&L confere com o cálculo manual', () => {
    const s = new SimSession(WIN, { day: makeDay('WINSIM', up) });
    const res = s.apply({
      type: 'bracket',
      bracket: { side: 'buy', qty: 3, entry: { type: 'market' }, stop: 25_940, target: 26_120 },
    });
    expect(res.ok).toBe(true);
    s.advance(60);
    const [t] = s.trades;
    expect(t).toBeDefined();
    // entrada no ask = 26.000; saída no alvo 26.120 (limite só executa quando o preço negocia através)
    expect(t!.avgEntry).toBe(26_000);
    expect(t!.avgExit).toBe(26_120);
    // bruto: 120 ticks × 3 × R$1,00 = R$360,00
    expect(t!.grossMinor).toBe(360_00);
    // emolumentos: R$0,25 × 3 contratos × 2 lados = R$1,50
    expect(t!.costsMinor).toBe(1_50);
    expect(t!.netAccountMinor).toBe(358_50);
    // risco: 60 ticks × 3 × R$1,00 = R$180,00 ⇒ 2R bruto, 1,9917R líquido
    expect(t!.riskMinor).toBe(180_00);
    expect(t!.grossR).toBeCloseTo(2, 10);
    expect(t!.r).toBeCloseTo(358.5 / 180, 10);
    expect(t!.closeReason).toBe('target');
    expect(cash(s)).toBe(20_000_00 + 358_50);
    expect(s.snapshot().orders).toHaveLength(0); // stop cancelado pelo OCO
  });

  it('stop: dispara e executa a mercado, com slippage de 1 tick', () => {
    const down = [26_000, ...ramp(26_000, 25_939, 40), ...new Array(20).fill(25_939)];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', down) });
    s.apply({
      type: 'bracket',
      bracket: { side: 'buy', qty: 3, entry: { type: 'market' }, stop: 25_940, target: 26_120 },
    });
    s.advance(60);
    const t = s.trades[0]!;
    expect(t.closeReason).toBe('stop');
    // preço cai: bid = último. O stop em 25.940 dispara quando o preço chega a 25.939 ou abaixo.
    expect(t.avgExit).toBeLessThanOrEqual(25_940);
    expect(t.grossMinor).toBe((t.avgExit! - 26_000) * 3 * 100);
    expect(t.r).toBeLessThan(-1);
  });

  it('gap através do stop: executa no preço do gap', () => {
    const gap = [26_000, 26_000, 25_990, 25_900, 25_900, 25_900];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', gap) });
    s.apply({
      type: 'bracket',
      bracket: { side: 'buy', qty: 1, entry: { type: 'market' }, stop: 25_940, target: 26_120 },
    });
    s.advance(5);
    const t = s.trades[0]!;
    expect(t.avgExit).toBe(25_900);
    expect(t.grossR).toBeCloseTo(-100 / 60, 10);
  });
});

describe('aceite da Fase 1: ação EU com bracket (LISSIM, conta em EUR)', () => {
  it('P&L com corretagem por ordem, emolumentos e execuções parciais', () => {
    const prices = [5_000, ...ramp(5_000, 5_310, 30), ...new Array(10).fill(5_310)];
    const s = new SimSession(
      { seed: 't', symbol: 'LISSIM', accountCurrency: 'EUR', openingBalanceMinor: 10_000_00 },
      { day: makeDay('LISSIM', prices, { spread: 2, volume: 100 }) },
    );
    // €10.000, 1% de risco, entrada 50,00 e stop 48,50 ⇒ 66 ações
    s.apply({
      type: 'bracket',
      bracket: { side: 'buy', qty: 66, entry: { type: 'market' }, stop: 4_850, target: 5_300 },
    });
    s.advance(40);
    const t = s.trades[0]!;
    expect(t.avgEntry).toBe(5_000);
    expect(t.avgExit).toBe(5_300);
    // alvo executou em partes: participação de 50% do volume (100) ⇒ 50 + 16
    const targetFills = s.fills.filter((f) => f.source === 'target');
    expect(targetFills.map((f) => f.qty)).toEqual([50, 16]);
    expect(t.grossMinor).toBe(300 * 66); // €198,00
    // corretagem €2 por ordem (entrada e alvo) + emolumentos 0,005% por execução
    const entryFee = Math.round(5_000 * 66 * 0.00005); // 16,5 ⇒ 17
    const exitFees = Math.round(5_300 * 50 * 0.00005) + Math.round(5_300 * 16 * 0.00005); // 13 + 4
    expect(t.costsMinor).toBe(2_00 + entryFee + 2_00 + exitFees);
    expect(t.netAccountMinor).toBe(t.grossMinor - t.costsMinor);
    expect(cash(s)).toBe(10_000_00 + t.netAccountMinor);
  });
});

describe('tipos de ordem', () => {
  const flat = new Array(30).fill(26_000);

  it('limite só executa quando o preço negocia através dele', () => {
    const p = [26_000, 25_999, 25_998, 25_998, 25_997, 25_997];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', p) });
    s.apply({ type: 'place', order: { side: 'buy', type: 'limit', qty: 1, limit: 25_998 } });
    s.advance(3); // chega a 25.998, mas não negocia abaixo
    expect(s.fills).toHaveLength(0);
    s.advance(1); // 25.997 < 25.998
    expect(s.fills).toHaveLength(1);
    expect(s.fills[0]!.price).toBe(25_998);
    expect(s.fills[0]!.liquidity).toBe('maker');
  });

  it('ordem a mercado grande consome vários níveis (slippage)', () => {
    const s = new SimSession(WIN, { day: makeDay('WINSIM', flat, { depth: 2 }) });
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 15 } });
    const prices = s.fills.map((f) => f.price);
    expect(prices.length).toBeGreaterThan(1);
    expect(Math.max(...prices)).toBeGreaterThan(26_000);
    expect(s.fills.reduce((a, f) => a + f.qty, 0)).toBe(15);
  });

  it('stop-limite pode não executar num gap', () => {
    const p = [26_000, 26_000, 25_900, 25_880, ...new Array(20).fill(25_880)];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', p) });
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
    s.apply({
      type: 'place',
      order: { side: 'sell', type: 'stop_limit', qty: 1, stop: 25_960, limit: 25_950 },
    });
    s.advance(10);
    expect(s.fills).toHaveLength(1); // só a compra: o gap pulou o limite
    expect(s.snapshot().position?.qty).toBe(1);
    expect(s.snapshot().orders[0]).toMatchObject({
      type: 'limit',
      limit: 25_950,
      status: 'working',
    });
  });

  it('OCO cancela a outra perna', () => {
    const p = [26_000, ...ramp(26_000, 26_020, 10), ...new Array(10).fill(26_020)];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', p) });
    s.apply({
      type: 'oco',
      legs: [
        { side: 'buy', type: 'stop', qty: 1, stop: 26_010 },
        { side: 'sell', type: 'stop', qty: 1, stop: 25_990 },
      ],
    });
    s.advance(10);
    expect(s.fills).toHaveLength(1);
    expect(
      [...s.orders.values()].filter((o) => o.status === 'cancelled').map((o) => o.cancelReason),
    ).toEqual(['oco']);
  });

  it('trailing stop por ticks acompanha a alta e protege o ganho', () => {
    const p = [26_000, ...ramp(26_000, 26_050, 20), ...ramp(26_049, 26_030, 20)];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', p) });
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
    s.apply({
      type: 'place',
      order: {
        side: 'sell',
        type: 'trailing_stop',
        qty: 1,
        trail: { mode: 'ticks', distance: 10 },
      },
    });
    s.advance(40);
    const t = s.trades[0]!;
    expect(t.closeReason).toBe('stop');
    expect(t.avgExit).toBeGreaterThanOrEqual(26_039); // topo 26.050 − 10, com até 1 tick de slippage
    expect(t.grossMinor).toBeGreaterThan(0);
  });

  it('IOC cancela o que não executar', () => {
    const s = new SimSession(WIN, { day: makeDay('WINSIM', flat) });
    s.apply({
      type: 'place',
      order: { side: 'buy', type: 'limit', qty: 1, limit: 25_990, tif: 'ioc' },
    });
    expect([...s.orders.values()][0]!.status).toBe('cancelled');
  });

  it('modificar e cancelar', () => {
    const s = new SimSession(WIN, { day: makeDay('WINSIM', flat) });
    const { orderIds } = s.apply({
      type: 'place',
      order: { side: 'buy', type: 'limit', qty: 1, limit: 25_990 },
    });
    const id = orderIds[0]!;
    expect(s.apply({ type: 'modify', id, limit: 25_995, qty: 2 }).ok).toBe(true);
    expect(s.orders.get(id)).toMatchObject({ limit: 25_995, qty: 2 });
    expect(s.apply({ type: 'cancel', id }).ok).toBe(true);
    expect(s.apply({ type: 'cancel', id }).reason).toBe('unknown_order');
  });
});

describe('rejeições', () => {
  const flat = new Array(30).fill(26_000);
  const make = (cfg: Partial<SessionConfig> = {}) =>
    new SimSession({ ...WIN, ...cfg }, { day: makeDay('WINSIM', flat) });

  it('stop do lado errado, geometria do bracket, quantidade', () => {
    const s = make();
    expect(
      s.apply({ type: 'place', order: { side: 'buy', type: 'stop', qty: 1, stop: 25_990 } }).reason,
    ).toBe('stop_wrong_side');
    expect(
      s.apply({
        type: 'bracket',
        bracket: { side: 'buy', qty: 1, entry: { type: 'market' }, stop: 26_100, target: 26_200 },
      }).reason,
    ).toBe('bracket_geometry');
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 0 } }).reason).toBe(
      'invalid_qty',
    );
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 21 } }).reason).toBe(
      'max_qty',
    );
  });

  it('margem insuficiente', () => {
    const s = make({ openingBalanceMinor: 300_00 }); // R$300 cobre 1 contrato (R$155), não 2
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 2 } }).reason).toBe(
      'insufficient_margin',
    );
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).ok).toBe(
      true,
    );
  });
});

describe('circuit breakers pessoais', () => {
  it('perda diária bloqueia novas entradas até o próximo pregão; saídas continuam', () => {
    // cada perda: stop de 60 ticks × 4 contratos = R$240 ≈ 1,2%; duas perdas passam de 2%
    const p = [
      26_000,
      ...ramp(26_000, 25_900, 30),
      ...ramp(25_900, 25_800, 30),
      ...new Array(20).fill(25_800),
    ];
    const s = new SimSession(WIN, { day: makeDay('WINSIM', p) });
    s.apply({
      type: 'bracket',
      bracket: { side: 'buy', qty: 4, entry: { type: 'market' }, stop: 25_940, target: 26_200 },
    });
    s.advance(30);
    s.apply({
      type: 'bracket',
      bracket: {
        side: 'buy',
        qty: 4,
        entry: { type: 'market' },
        stop: s.last - 60,
        target: s.last + 100,
      },
    });
    s.advance(30);
    expect(s.trades).toHaveLength(2);
    expect(s.snapshot().risk).toMatchObject({ status: 'locked', reason: 'daily_loss' });
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).reason).toBe(
      'risk_locked',
    );
  });

  it('pausa obrigatória após 3 perdas seguidas', () => {
    const s = new SimSession(
      { ...WIN, risk: { maxDailyLossPct: null, maxDailyLossR: null, maxWeeklyLossPct: null } },
      { day: makeDay('WINSIM', new Array(2000).fill(26_000), { spread: 2 }) },
    );
    for (let i = 0; i < 3; i++) {
      s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }); // paga o spread
      s.apply({ type: 'flatten' });
      s.advance(1);
    }
    expect(s.snapshot().risk).toMatchObject({ status: 'paused', reason: 'consecutive_losses' });
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).reason).toBe(
      'risk_paused',
    );
    s.advance(15 * 60);
    expect(s.snapshot().risk.status).toBe('ok');
  });

  it('máximo de trades por dia', () => {
    const s = new SimSession(
      {
        ...WIN,
        risk: {
          maxTradesPerDay: 2,
          pauseAfterConsecutiveLosses: null,
          maxDailyLossPct: null,
          maxDailyLossR: null,
        },
      },
      { day: makeDay('WINSIM', new Array(100).fill(26_000)) },
    );
    for (let i = 0; i < 2; i++) {
      s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
      s.apply({ type: 'flatten' });
    }
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).reason).toBe(
      'max_trades',
    );
  });
});

describe('zeragem, margem de CFD e câmbio', () => {
  it('zeragem compulsória antes do fechamento e bloqueio de novas entradas', () => {
    const steps = 33_900; // WIN 09:00–18:25
    const s = new SimSession(WIN, { day: makeDay('WINSIM', new Array(steps).fill(26_000)) });
    s.advance(100);
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 2 } });
    s.apply({ type: 'place', order: { side: 'sell', type: 'limit', qty: 2, limit: 26_500 } });
    s.advance(steps - 15 * 60 - 100);
    expect(s.status).toBe('closing');
    expect(s.snapshot().position).toBeNull();
    expect(s.trades[0]!.closeReason).toBe('flatten_eod');
    expect(s.snapshot().orders).toHaveLength(0);
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).reason).toBe(
      'market_closed',
    );
  });

  it('CFD: close-out a 50% da margem e proteção de saldo negativo', () => {
    // €1.000 de conta; IDXCFD 18.000 (180.000 ticks de 0,1); 1 CFD a 20:1 ⇒ margem €900
    const p = [180_000, 180_000, ...ramp(180_000, 170_000, 20), ...new Array(10).fill(170_000)];
    const s = new SimSession(
      { seed: 't', symbol: 'IDXCFD', accountCurrency: 'EUR', openingBalanceMinor: 1_000_00 },
      { day: makeDay('IDXCFD', p, { spread: 10 }) },
    );
    expect(s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } }).ok).toBe(
      true,
    );
    s.advance(30);
    expect(s.trades[0]?.closeReason).toBe('closeout');
    expect(s.ledger.balance('cash', 'EUR')).toBeGreaterThanOrEqual(0);
  });

  it('câmbio: resultado em USD convertido para conta em BRL com spread', () => {
    const p = [24_000, ...ramp(24_000, 24_040, 10), ...new Array(10).fill(24_040)]; // MESSIM 6.000,00
    const s = new SimSession(
      { seed: 't', symbol: 'MESSIM', accountCurrency: 'BRL', openingBalanceMinor: 20_000_00 },
      { day: makeDay('MESSIM', p) },
    );
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
    s.advance(12);
    s.apply({ type: 'flatten' });
    const t = s.trades[0]!;
    // compra no ask 24.000; venda no bid = 24.040 − 1 tick de spread = 24.039 ⇒ 39 ticks × US$1,25
    expect(t.avgExit).toBe(24_039);
    expect(t.grossMinor).toBe(39 * 125);
    // custos: US$0,50 de corretagem + US$0,35 de taxa por lado
    expect(t.costsMinor).toBe(2 * (50 + 35));
    // cada lançamento converte a 5,50 com 0,5% contra o cliente: recebimento × 0,995, pagamento × 1,005
    const expected =
      Math.round(39 * 125 * 5.5 * 0.995) -
      2 * Math.round(50 * 5.5 * 1.005) -
      2 * Math.round(35 * 5.5 * 1.005);
    expect(t.netAccountMinor).toBe(expected);
    expect(s.ledger.balance('cash', 'BRL')).toBe(20_000_00 + expected);
    // o caixa em USD não existe: tudo passou pela conta de compensação cambial
    expect(s.ledger.balance('cash', 'USD')).toBe(0);
  });
});
