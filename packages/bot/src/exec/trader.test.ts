import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runBacktest } from '../backtest';
import type { Candle } from '../analysis/candles';
import { fetchCandles } from '../market/binance';
import { parseCandles, toCsv } from '../market/csv';
import { addCommand, loadState, updatePaper } from '../paper';
import { Limits } from '../risk/limits';
import { floorToStep, planTrade, positionSize } from '../risk/sizing';
import {
  breakout,
  candle,
  config,
  FREE,
  hammerPullback,
  M15,
  randomWalk,
  T0,
  uptrend,
} from '../test-utils';
import { Trader, type Position } from './trader';

const free = config({ market: FREE });

describe('tamanho da posição', () => {
  const size = (cfg = free, riskPct = 0.01) => {
    const plan = planTrade('compra', 100, 98, 2, cfg.market)!;
    return {
      plan,
      size: positionSize({
        capital: 1000,
        riskPct,
        lossPerUnit: plan.lossPerUnit,
        entry: plan.entry,
        maxLeverage: 3,
        market: cfg.market,
      }),
    };
  };

  it('capital 1000, risco 1%, entrada 100, stop 98 → 5 unidades, alvo 104', () => {
    const { plan, size: s } = size();
    expect(plan.target).toBeCloseTo(104, 10);
    expect(s).toMatchObject({ ok: true, qty: 5 });
  });

  it('com custos: menos unidades e alvo mais longe, ganho líquido = 2 × perda líquida', () => {
    const cfg = config({ market: { feePct: 0.001, spreadPct: 0, slippagePct: 0 } });
    const { plan, size: s } = size(cfg);
    expect(plan.lossPerUnit).toBeCloseTo(2 + 0.001 * (100 + 98), 10);
    expect(s.ok && s.qty).toBe(floorToStep(10 / plan.lossPerUnit, 0.00001));
    expect(plan.target).toBeGreaterThan(104);
    const net = plan.target - plan.entry - 0.001 * (plan.entry + plan.target);
    expect(net).toBeCloseTo(2 * plan.lossPerUnit, 10);
  });

  it('com passo mínimo arredonda para baixo; abaixo do mínimo não opera', () => {
    const cfg = config({ market: { ...FREE, qtyStep: 2, minQty: 2 } });
    expect(size(cfg).size).toMatchObject({ ok: true, qty: 4 });
    const big = config({ market: { ...FREE, qtyStep: 6, minQty: 6 } });
    expect(size(big).size).toMatchObject({ ok: false });
  });

  it('a venda é simétrica', () => {
    const plan = planTrade('venda', 100, 102, 2, free.market)!;
    expect(plan.target).toBeCloseTo(96, 10);
    const costly = planTrade('venda', 100, 102, 2, config().market)!;
    expect(costly.target).toBeLessThan(96);
  });

  it('risco acima de 2% é recusado', () => {
    expect(() => config({ risk: { riskPct: 0.021 } })).toThrow(/2%/);
    expect(size(free, 0.03).size).toEqual({ ok: false, reason: 'risco acima de 2% é recusado' });
  });

  it('a alavancagem máxima limita o tamanho', () => {
    const r = positionSize({
      capital: 1000,
      riskPct: 0.01,
      lossPerUnit: 0.1,
      entry: 100,
      maxLeverage: 3,
      market: free.market,
    });
    expect(r).toMatchObject({ ok: true, qty: 30, limitedByLeverage: true });
  });
});

describe('paragens', () => {
  const limits = () => {
    const l = new Limits(1000, config().risk, 'Europe/Lisbon');
    l.roll(T0);
    return l;
  };

  it('2 stops seguidos param o dia; o dia seguinte recomeça', () => {
    const l = limits();
    l.close(-10, true);
    expect(l.blocked()).toBeNull();
    l.close(-10, true);
    expect(l.blocked()).toContain('2 stops seguidos');
    l.roll(T0 + 86_400_000);
    expect(l.blocked()).toBeNull();
  });

  it('um alvo pelo meio quebra a sequência', () => {
    const l = limits();
    l.close(-10, true);
    l.close(20, false);
    l.close(-10, true);
    expect(l.blocked()).toBeNull();
  });

  it('perda de 3% no dia', () => {
    const l = limits();
    l.close(-30, false);
    expect(l.blocked()).toContain('3% no dia');
  });

  it('não abre se o stop levasse o dia além dos 3%', () => {
    const l = limits();
    l.close(-20, true);
    expect(l.blocked(10)).toBeNull();
    expect(l.blocked(11)).toContain('limite de perda do dia');
  });

  it('queda de 10% desde o máximo só se levanta à mão', () => {
    const l = limits();
    l.close(200, false);
    l.close(-120, false);
    l.roll(T0 + 86_400_000);
    expect(l.blocked()).toContain('paragem total');
    l.lift();
    expect(l.blocked()).toBeNull();
  });
});

describe('execução', () => {
  const open = (direction: Position['direction'], stop: number, target: number) => {
    const t = new Trader(free);
    t.position = { direction, openT: T0, entry: 100, stop, target, qty: 1, riskValue: 2 };
    return t;
  };

  it('vela que toca stop e alvo conta como stop (compra e venda)', () => {
    for (const [dir, stop, target] of [
      ['compra', 98, 104],
      ['venda', 102, 96],
    ] as const) {
      const t = open(dir, stop, target);
      t.onCandle(candle(100, 105, 95, 100));
      expect(t.trades[0]).toMatchObject({ exitReason: 'stop', exit: stop, r: -1 });
    }
  });

  it('salto além do stop executa na abertura (compra e venda)', () => {
    const long = open('compra', 98, 104);
    long.onCandle(candle(95, 96, 94, 95));
    expect(long.trades[0]).toMatchObject({ exitReason: 'salto além do stop', exit: 95 });
    const short = open('venda', 102, 96);
    short.onCandle(candle(105, 106, 104, 105));
    expect(short.trades[0]).toMatchObject({ exitReason: 'salto além do stop', exit: 105 });
  });

  const scenario = () => hammerPullback(breakout(uptrend()));

  it('sinal → entrada na abertura seguinte → alvo', () => {
    const ch = scenario().to(113).to(116);
    const t = new Trader(free);
    ch.candles.forEach((c) => t.onCandle(c));
    expect(t.journal.map((e) => e.kind)).toEqual(['sinal', 'entrada', 'saida']);
    expect(t.trades[0]).toMatchObject({ direction: 'compra', entry: 111.7, exitReason: 'alvo' });
    expect(t.trades[0]!.r).toBeCloseTo(2, 3);
  });

  it('rejeita quando o custo passa 15% do risco e regista o motivo', () => {
    const ch = scenario().to(113);
    const t = new Trader(config());
    ch.candles.forEach((c) => t.onCandle(c));
    expect(t.trades).toHaveLength(0);
    expect(t.journal.at(-1)).toMatchObject({
      kind: 'rejeitado',
      reason: 'custo acima de 15% do risco',
    });
  });

  it('rejeita se a abertura já estiver além do stop', () => {
    const ch = scenario().add(110, 110.2, 109, 109.5);
    const t = new Trader(free);
    ch.candles.forEach((c) => t.onCandle(c));
    expect(t.journal.at(-1)).toMatchObject({ reason: 'a abertura já está além do stop' });
  });

  it('não decide com dados em atraso nem logo a seguir a um buraco', () => {
    const late = new Trader(free);
    const ch = scenario();
    ch.candles.forEach((c, i) =>
      late.onCandle(i === ch.candles.length - 1 ? { ...c, late: true } : c),
    );
    expect(late.journal.at(-1)).toMatchObject({ reason: 'dados em atraso' });

    const gap = new Trader(free);
    // falta uma vela a meio do pullback: o setup é descartado
    ch.candles.filter((_, i) => i !== ch.candles.length - 3).forEach((c) => gap.onCandle(c));
    expect(gap.journal).toEqual([]);
  });

  it('não regista uma entrada que o bot, parado, não podia ter feito', () => {
    const ch = scenario().to(113);
    const t = new Trader(free);
    ch.candles.forEach((c, i) =>
      t.onCandle(i === ch.candles.length - 1 ? { ...c, late: true } : c),
    );
    expect(t.position).toBeNull();
    expect(t.journal.map((e) => e.reason).at(-1)).toBe('dados em atraso');
  });

  it('recusa velas fora de ordem ou duplicadas', () => {
    const t = new Trader(free);
    t.onCandle(candle(100, 101, 99, 100, 1));
    expect(() => t.onCandle(candle(100, 101, 99, 100, 1))).toThrow(/duplicadas/);
  });
});

describe('sem usar o futuro e com simetria', () => {
  const candles = randomWalk('anti-futuro', 24_000);
  const wide = config({ market: FREE, risk: { maxLeverage: 10, maxDrawdownPct: 0.5 } });
  const run = (data: readonly Candle[]) => {
    const t = new Trader(wide);
    data.forEach((c) => t.onCandle(c));
    return t;
  };
  const full = run(candles);

  it('o cenário aleatório produz operações (senão os testes abaixo não provam nada)', () => {
    expect(full.trades.length).toBeGreaterThan(3);
  });

  it('o resultado na vela N não muda quando se acrescentam velas depois', () => {
    for (const n of [2000, 9000, 18_000]) {
      const part = run(candles.slice(0, n));
      const cut = candles[n - 1]!.t;
      expect(part.journal).toEqual(full.journal.filter((e) => Date.parse(e.time) <= cut));
    }
  });

  it('o gráfico invertido dá as mesmas operações com o lado trocado', () => {
    const K = 40_000;
    const flipped = run(
      candles.map((c) => ({ ...c, o: K - c.o, h: K - c.l, l: K - c.h, c: K - c.c })),
    );
    const shape = (t: Trader, flip: boolean) =>
      t.trades.map((x) => ({
        openT: x.openT,
        closeT: x.closeT,
        direction: flip ? (x.direction === 'compra' ? 'venda' : 'compra') : x.direction,
        stop: Number((flip ? K - x.stop : x.stop).toFixed(6)),
        target: Number((flip ? K - x.target : x.target).toFixed(6)),
        exitReason: x.exitReason,
      }));
    expect(shape(flipped, true)).toEqual(shape(full, false));
  });

  it('o backtest repete exatamente o mesmo resultado', () => {
    const a = runBacktest(candles, wide);
    expect(a.metrics.trades).toBe(runBacktest(candles, wide).metrics.trades);
    expect(a.metrics.long.trades + a.metrics.short.trades).toBe(a.metrics.trades);
  });
});

describe('dados', () => {
  const rows = [candle(100.5, 101, 99.5, 100, 0), candle(100, 102, 99, 101, 1)];

  it('o CSV vai e volta sem perder casas decimais', () => {
    expect(parseCandles(toCsv(rows), M15).candles).toEqual(rows);
  });

  it('conta buracos e recusa duplicados e intervalo errado', () => {
    expect(parseCandles(toCsv([rows[0]!, candle(100, 101, 99, 100, 4)]), M15).gaps).toBe(1);
    expect(() => parseCandles(toCsv([rows[0]!, rows[0]!]), M15)).toThrow(/duplicada/);
    expect(() => parseCandles(toCsv(rows), 3_600_000)).toThrow(/Intervalo/);
  });

  const kline = (i: number) => [T0 + i * M15, '100', '101', '99', '100', '1'];
  const base = {
    symbol: 'BTCUSDT',
    interval: '15m',
    intervalMs: M15,
    startTime: T0,
    sleep: async () => {},
  };

  it('repete depois de um 429, para no 418 e ignora a vela por fechar', async () => {
    const replies = [
      new Response('', { status: 429, headers: { 'retry-after': '1' } }),
      Response.json([kline(0), kline(1), kline(2)]),
    ];
    const got = await fetchCandles({
      ...base,
      now: T0 + 2.5 * M15,
      fetchFn: async () => replies.shift()!,
    });
    expect(got.map((c) => c.t)).toEqual([T0, T0 + M15]);
    await expect(
      fetchCandles({
        ...base,
        now: T0 + 5 * M15,
        fetchFn: async () => new Response('', { status: 418 }),
      }),
    ).rejects.toThrow('HTTP 418');
  });

  it('desiste ao fim de 5 tentativas', async () => {
    let calls = 0;
    await expect(
      fetchCandles({
        ...base,
        now: T0 + 5 * M15,
        fetchFn: async () => {
          calls++;
          return new Response('', { status: 503 });
        },
      }),
    ).rejects.toThrow('5 tentativas');
    expect(calls).toBe(5);
  });
});

describe('simulação ao vivo', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const server = (candles: readonly Candle[]) => async (url: string | URL | Request) => {
    const from = Number(new URL(String(url)).searchParams.get('startTime'));
    return Response.json(
      candles
        .filter((c) => c.t >= from)
        .slice(0, 1000)
        .map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]),
    );
  };

  it('reiniciar não duplica o diário e a paragem manual mantém-se', async () => {
    dir = mkdtempSync(join(tmpdir(), 'yes-bot-'));
    const ch = hammerPullback(breakout(uptrend()));
    const at = (n: number) => ch.candles[n - 1]!.t + M15 + 1000;
    const total = ch.candles.length;
    // começa duas velas antes do gatilho, com o resto como aquecimento
    await updatePaper(dir, free, at(total - 2), server(ch.candles));
    expect(loadState(dir)!.tradeFrom).toBe(ch.candles[total - 2]!.t);
    await updatePaper(dir, free, at(total - 1), server(ch.candles));
    const signal = await updatePaper(dir, free, at(total), server(ch.candles));
    expect(signal.news.map((e) => e.kind)).toEqual(['sinal']);
    const again = await updatePaper(dir, free, at(total) + 5000, server(ch.candles));
    expect(again.news).toEqual([]);
    expect(again.trader.journal).toEqual(signal.trader.journal);

    expect(addCommand(dir, 'parar', at(total) + 6000)).toBe(true);
    const stopped = await updatePaper(dir, free, at(total) + 7000, server(ch.candles));
    expect(stopped.trader.limits.blocked()).toBe('paragem manual');
    expect(stopped.trader.pending).toBeNull();
  });

  it('velas que chegam tarde ficam marcadas e não geram entradas', async () => {
    dir = mkdtempSync(join(tmpdir(), 'yes-bot-'));
    const ch = hammerPullback(breakout(uptrend()));
    const total = ch.candles.length;
    await updatePaper(dir, free, ch.candles[total - 4]!.t + M15 + 1000, server(ch.candles));
    const r = await updatePaper(dir, free, ch.candles[total - 1]!.t + 10 * M15, server(ch.candles));
    expect(r.news.map((e) => e.reason)).toEqual(['dados em atraso']);
  });
});
