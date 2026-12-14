import { describe, expect, it } from 'vitest';
import { VENUES, getInstrument } from '@yestrading/shared';
import { generateDay, type MarketDay } from './generator';
import { bookAt, quoteAt } from './book';
import { buildBars, aggregateBars } from './bars';
import { generateCalendar } from './calendar';
import { createRng } from '../rng';
import { SimSession } from '../broker/session';

const WIN = getInstrument('WINSIM');
const day = (seed: string) => generateDay(seed, WIN, VENUES.B3_WIN);

function minuteReturns(d: MarketDay): number[] {
  const out: number[] = [];
  for (let t = 60; t < d.totalSteps; t += 60) out.push(Math.log(d.last[t]! / d.last[t - 60]!));
  return out;
}

const SEEDS = Array.from({ length: 12 }, (_, i) => `calib-${i}`);

describe('simulador sintético: determinismo', () => {
  it('mesma seed ⇒ mesmo pregão; seeds diferentes ⇒ pregões diferentes', () => {
    const a = day('2026-11-30');
    const b = day('2026-11-30');
    expect(Array.from(a.last)).toEqual(Array.from(b.last));
    expect(Array.from(a.volume)).toEqual(Array.from(b.volume));
    expect(a.calendar).toEqual(b.calendar);
    expect(Array.from(day('2026-12-01').last.slice(0, 100))).not.toEqual(
      Array.from(a.last.slice(0, 100)),
    );
  });

  it('valores de referência estáveis (golden)', () => {
    const d = day('yes-golden');
    expect([
      d.last[0],
      d.last[1000],
      d.last[d.totalSteps - 1],
      d.volume[500],
      d.spread[10],
    ]).toMatchSnapshot();
  });

  it('preços positivos, spread ≥ 1 e livro coerente', () => {
    const d = day('sanidade');
    for (let t = 0; t < d.totalSteps; t += 97) {
      expect(d.last[t]).toBeGreaterThan(0);
      expect(d.spread[t]).toBeGreaterThanOrEqual(1);
      const b = bookAt(d, t);
      expect(b.bid).toBeLessThan(b.ask);
      expect(b.bids[0]!.price).toBe(b.bid);
      expect(b.asks[0]!.price).toBe(b.ask);
      for (const l of [...b.bids, ...b.asks]) expect(l.size).toBeGreaterThan(0);
      expect(bookAt(d, t)).toEqual(b); // determinístico
      const q = quoteAt(d, t);
      expect(q.bid === d.last[t] || q.ask === d.last[t]).toBe(true);
    }
  });
});

describe('simulador sintético: calibração (docs/simulator.md)', () => {
  const days = SEEDS.map(day);

  it('volatilidade diária perto do alvo', () => {
    const daily = days.map((d) => Math.log(d.last[d.totalSteps - 1]! / d.last[0]!));
    const sd = Math.sqrt(daily.reduce((a, x) => a + x * x, 0) / daily.length);
    expect(sd).toBeGreaterThan(WIN.sim.dailyVol * 0.4);
    expect(sd).toBeLessThan(WIN.sim.dailyVol * 2.5);
  });

  it('clusters de volatilidade: autocorrelação positiva dos retornos ao quadrado', () => {
    let acf = 0;
    for (const d of days) {
      const r2 = minuteReturns(d).map((x) => x * x);
      const m = r2.reduce((a, x) => a + x, 0) / r2.length;
      let num = 0;
      let den = 0;
      for (let i = 0; i < r2.length; i++) {
        den += (r2[i]! - m) ** 2;
        if (i > 0) num += (r2[i]! - m) * (r2[i - 1]! - m);
      }
      acf += num / den;
    }
    expect(acf / days.length).toBeGreaterThan(0.05);
  });

  it('caudas gordas: curtose dos retornos de 1 min acima da normal', () => {
    const r = days.flatMap(minuteReturns);
    const m = r.reduce((a, x) => a + x, 0) / r.length;
    const v = r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length;
    const k = r.reduce((a, x) => a + (x - m) ** 4, 0) / r.length / (v * v);
    expect(k).toBeGreaterThan(4);
  });

  it('volume em U: abertura e fechamento acima do almoço', () => {
    let open = 0;
    let lunch = 0;
    let close = 0;
    for (const d of days) {
      const T = d.totalSteps;
      const avg = (a: number, b: number) => {
        let s = 0;
        for (let t = a; t < b; t++) s += d.volume[t]!;
        return s / (b - a);
      };
      open += avg(0, 1800);
      lunch += avg(Math.floor(T / 2) - 900, Math.floor(T / 2) + 900);
      close += avg(T - 1800, T);
    }
    expect(open).toBeGreaterThan(lunch * 1.3);
    expect(close).toBeGreaterThan(lunch * 1.3);
  });

  it('spread alarga em notícias', () => {
    const withNews = SEEDS.map(day).filter((d) => d.calendar.length > 0);
    expect(withNews.length).toBeGreaterThan(0);
    let atNews = 0;
    let base = 0;
    let n = 0;
    for (const d of withNews)
      for (const e of d.calendar) {
        if (e.step < 1200) continue; // longe da abertura, que já alarga
        atNews += d.spread[e.step]!;
        base += d.spread[e.step - 900]!;
        n++;
      }
    if (n > 0) expect(atNews / n).toBeGreaterThan(base / n);
  });

  it('calendário fixo por pregão e dentro do horário', () => {
    const c = generateCalendar('x', VENUES.EURONEXT_LIS);
    expect(c).toEqual(generateCalendar('x', VENUES.EURONEXT_LIS));
    for (const e of c) expect(e.name).toMatch(/fictício/);
  });

  it('sem almoço grátis: entradas aleatórias com stop e alvo simétricos ≈ 0 no bruto e negativas no líquido', () => {
    const rs: number[] = [];
    const grossRs: number[] = [];
    for (let k = 0; k < 30; k++) {
      const s = new SimSession({
        seed: `nfl-${k}`,
        symbol: 'WINSIM',
        accountCurrency: 'BRL',
        openingBalanceMinor: 1_000_000_00,
        risk: {
          maxDailyLossPct: null,
          maxDailyLossR: null,
          maxWeeklyLossPct: null,
          maxTradesPerDay: null,
          pauseAfterConsecutiveLosses: null,
        },
      });
      const pick = createRng(`entradas-${k}`);
      while (s.status === 'open' && s.step < s.day.totalSteps - 1800) {
        s.advance(pick.int(60, 600));
        if (s.snapshot().position || s.snapshot().orders.length) continue;
        const buy = pick.next() < 0.5;
        const d = 40; // 200 pontos para cada lado
        s.apply({
          type: 'bracket',
          bracket: {
            side: buy ? 'buy' : 'sell',
            qty: 1,
            entry: { type: 'market' },
            stop: s.last + (buy ? -d : d),
            target: s.last + (buy ? d : -d),
          },
        });
      }
      s.apply({ type: 'flatten' });
      for (const t of s.trades) {
        if (t.r !== null && t.grossR !== null) {
          rs.push(t.r);
          grossRs.push(t.grossR);
        }
      }
    }
    const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
    const sd = (xs: number[]) =>
      Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1));
    expect(rs.length).toBeGreaterThan(400);
    const tGross = (mean(grossRs) / sd(grossRs)) * Math.sqrt(grossRs.length);
    // bruto (só spread e slippage): sem vantagem estatística
    expect(Math.abs(tGross)).toBeLessThan(3);
    expect(Math.abs(mean(grossRs))).toBeLessThan(0.1);
    // líquido: negativo
    expect(mean(rs)).toBeLessThan(0);
    expect(mean(rs)).toBeLessThan(mean(grossRs));
  }, 120_000);
});

describe('barras', () => {
  it('1m agregado em 5m bate com 5m direto', () => {
    const d = day('barras');
    const upTo = 3600 - 1;
    const direct = buildBars(d, 300, upTo);
    const agg = aggregateBars(buildBars(d, 60, upTo), 5, 60);
    expect(agg).toEqual(direct);
  });
});
