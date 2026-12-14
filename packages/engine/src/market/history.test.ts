import { describe, expect, it } from 'vitest';
import { VENUES, getInstrument, zonedParts, zonedTimeToEpoch } from '@yestrading/shared';
import { generateDay } from './generator';
import type { Bar } from './bars';
import {
  HISTORY_BARS,
  STACK_TFS,
  TF_SECONDS,
  bucketBars,
  dayPath,
  previousSessionDates,
  replayHistory,
  sessionOpenSec,
  syntheticHistory,
  timeframeSeries,
} from './history';
import { stackAt, timeframeStack, candleCloseIn } from '../mtf';
import type { CsvBar } from './replay';
import { createRng } from '../rng';

const WIN = getInstrument('WINSIM');
const BTC = getInstrument('BTCCFD');
const DATE = '2026-12-07'; // segunda-feira

describe('histórico de pregões anteriores', () => {
  it('datas anteriores pulam o fim de semana (cripto opera todo dia)', () => {
    expect(previousSessionDates(VENUES.B3_WIN, DATE, 3)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(previousSessionDates(VENUES.CFD_CRYPTO, DATE, 2)).toEqual(['2026-12-05', '2026-12-06']);
  });

  it('sintético: determinístico, no tamanho certo e colado no dia anterior do pregão', () => {
    const day = generateDay('hist-a', WIN, VENUES.B3_WIN);
    const a = syntheticHistory(day, WIN, VENUES.B3_WIN, DATE);
    const b = syntheticHistory(day, WIN, VENUES.B3_WIN, DATE);
    expect(a).toEqual(b);
    for (const tf of STACK_TFS) expect(a.bars[tf]).toHaveLength(HISTORY_BARS[tf]);
    const last = a.bars['1D'].at(-1)!;
    expect(last.c).toBe(day.prevClose);
    expect(last.h).toBe(day.prevHigh);
    expect(last.l).toBe(day.prevLow);
    expect(last.t).toBe(sessionOpenSec(VENUES.B3_WIN, '2026-12-04'));
    const open = sessionOpenSec(VENUES.B3_WIN, DATE);
    for (const tf of STACK_TFS) {
      const bars = a.bars[tf];
      for (let i = 1; i < bars.length; i++) expect(bars[i]!.t).toBeGreaterThan(bars[i - 1]!.t);
      expect(bars.at(-1)!.t).toBeLessThan(open);
      for (const x of bars) {
        expect(x.h).toBeGreaterThanOrEqual(Math.max(x.o, x.c));
        expect(x.l).toBeLessThanOrEqual(Math.min(x.o, x.c));
      }
    }
  });

  it('sintético: as velas intradiárias do último pregão batem com a vela diária', () => {
    const day = generateDay('hist-b', WIN, VENUES.B3_WIN);
    const h = syntheticHistory(day, WIN, VENUES.B3_WIN, DATE);
    const d = h.bars['1D'].at(-1)!;
    for (const tf of ['4H', '15m', '5m'] as const) {
      const ofDay = h.bars[tf].filter((b) => b.t >= d.t);
      expect(ofDay[0]!.o).toBe(d.o);
      expect(ofDay.at(-1)!.c).toBe(d.c);
      expect(Math.max(...ofDay.map((b) => b.h))).toBe(d.h);
      expect(Math.min(...ofDay.map((b) => b.l))).toBe(d.l);
      expect(ofDay.reduce((s, b) => s + b.v, 0)).toBe(d.v);
    }
  });

  it('4H ancorado na abertura do pregão (09:00, 13:00, 17:00 na B3)', () => {
    const day = generateDay('hist-c', WIN, VENUES.B3_WIN);
    const h = syntheticHistory(day, WIN, VENUES.B3_WIN, DATE);
    const d = h.bars['1D'].at(-1)!;
    const times = h.bars['4H']
      .filter((b) => b.t >= d.t)
      .map((b) => zonedParts(b.t * 1000, 'America/Sao_Paulo').hms.slice(0, 5));
    expect(times).toEqual(['09:00', '13:00', '17:00']);
  });

  it('cripto (24 h): histórico também cobre os quatro tempos', () => {
    const day = generateDay('hist-d', BTC, VENUES.CFD_CRYPTO);
    const h = syntheticHistory(day, BTC, VENUES.CFD_CRYPTO, DATE);
    for (const tf of STACK_TFS) expect(h.bars[tf]).toHaveLength(HISTORY_BARS[tf]);
  });

  it('replay: pregões reais anteriores, remapeados para antes da sessão, sem o próprio dia', () => {
    const venue = VENUES.B3_WIN;
    const bars: CsvBar[] = [];
    for (const date of ['2025-03-06', '2025-03-07', '2025-03-10']) {
      const open = zonedTimeToEpoch(date, venue.open, venue.timeZone);
      for (let m = -10; m < 120; m++)
        bars.push({ t: open + m * 60_000, o: 100 + m, h: 101 + m, l: 99 + m, c: 100.5 + m, v: 10 });
    }
    const h = replayHistory(bars, '2025-03-10', WIN, venue, DATE, 60);
    expect(h.source).toBe('replay');
    expect(h.bars['1D']).toHaveLength(2);
    // barras antes da abertura (m < 0) ficam de fora
    expect(h.bars['1D'][0]).toMatchObject({ o: 20, v: 1200 });
    expect(h.bars['1D'].map((b) => b.t)).toEqual([
      sessionOpenSec(venue, '2026-12-03'),
      sessionOpenSec(venue, '2026-12-04'),
    ]);
    expect(h.bars['5m']).toHaveLength(48);
    // barras de 15 min não viram velas de 5 min
    expect(replayHistory(bars, '2025-03-10', WIN, venue, DATE, 900).bars['5m']).toHaveLength(0);
  });
});

describe('séries por tempo gráfico', () => {
  const bar = (t: number, c: number): Bar => ({ t, o: c, h: c + 1, l: c - 1, c, v: 1 });

  it('agrupa a partir da âncora e junta o histórico com o pregão atual', () => {
    const open = 1_000_000;
    const minutes = Array.from({ length: 30 }, (_, i) => bar(open + i * 60, 100 + i));
    const five = bucketBars(minutes, 300, open);
    expect(five).toHaveLength(6);
    expect(five[0]).toMatchObject({ t: open, o: 100, c: 104, h: 105, l: 99, v: 5 });
    const history = {
      source: 'synthetic' as const,
      bars: { '1D': [bar(open - 86_400, 90)], '4H': [], '15m': [], '5m': [bar(open - 300, 99)] },
    };
    const s = timeframeSeries(history, '5m', minutes, open);
    expect(s).toHaveLength(7);
    expect(s[0]!.c).toBe(99);
    const d = timeframeSeries(history, '1D', minutes, open);
    expect(d.map((b) => b.c)).toEqual([90, 129]);
    expect(timeframeSeries(history, '1m', minutes, open)).toHaveLength(30);
  });

  it('contagem até a vela fechar, limitada ao fim do pregão', () => {
    const open = 0;
    expect(candleCloseIn('5m', 61, open, 10_000)).toBe(239);
    expect(candleCloseIn('4H', 3600, open, 20_000)).toBe(TF_SECONDS['4H'] - 3600);
    expect(candleCloseIn('4H', 9000, open, 10_000)).toBe(1000);
    expect(candleCloseIn('1D', 9000, open, 10_000)).toBe(1000);
  });
});

describe('stack no pregão', () => {
  it('lê os quatro tempos sem olhar o futuro', () => {
    const day = generateDay('stack-a', WIN, VENUES.B3_WIN);
    const history = syntheticHistory(day, WIN, VENUES.B3_WIN, DATE);
    const open = sessionOpenSec(VENUES.B3_WIN, DATE);
    const early = stackAt(day, history, open, 30 * 60);
    expect(early.readings.map((r) => r.tf)).toEqual(['1D', '4H', '15m', '5m']);
    // com o histórico, até o 5m tem velas suficientes logo na abertura
    for (const r of early.readings) expect(r.trend).not.toBeNull();
    // mudar o futuro do pregão não muda a leitura de agora
    const changed = { ...day, last: day.last.slice() };
    for (let s = 31 * 60; s < day.totalSteps; s++) changed.last[s] = day.last[s]! + 500;
    expect(stackAt(changed, history, open, 30 * 60)).toEqual(early);
  });

  it('sem histórico, o stack diz que faltam dados no começo', () => {
    const day = generateDay('stack-b', WIN, VENUES.B3_WIN);
    const v = stackAt(day, null, sessionOpenSec(VENUES.B3_WIN, DATE), 10 * 60);
    expect(v.level).toBe('sem_dados');
    expect(v.allowed).toBe('both');
  });

  it('séries montadas à mão: tendência e veredito', () => {
    const series = (step: number, n = 40) =>
      Array.from({ length: n }, (_, i) => ({
        h: 100 + i * step + 1,
        l: 100 + i * step - 1,
        c: 100 + i * step,
      }));
    const up = timeframeStack({
      '1D': series(1),
      '4H': series(1),
      '15m': series(1),
      '5m': series(1),
    });
    expect(up.level).toBe('alinhado');
    expect(up.allowed).toBe('long');
    expect(up.agreeing).toBe(4);
  });
});

describe('caminho intradiário do histórico', () => {
  it('abre em o, fecha em c e toca exatamente h e l', () => {
    const rng = createRng('path');
    for (let k = 0; k < 300; k++) {
      const l = 100;
      const h = 105 + Math.floor(rng.next() * 200);
      const o = l + Math.floor(rng.next() * (h - l + 1));
      const c = l + Math.floor(rng.next() * (h - l + 1));
      const n = 4 + Math.floor(rng.next() * 600);
      const p = dayPath(o, h, l, c, n, rng);
      expect(p).toHaveLength(n);
      expect([p[0], p.at(-1), Math.max(...p), Math.min(...p)]).toEqual([o, c, h, l]);
    }
  });

  it('sem trechos achatados: nenhuma hora de velas de 5 min com amplitude mínima', () => {
    for (const [sym, venue] of [
      ['WINSIM', VENUES.B3_WIN],
      ['MNQSIM', VENUES.CME_EQUITY],
      ['IDXCFD', VENUES.CFD_EU],
    ] as const) {
      const spec = getInstrument(sym);
      for (let i = 0; i < 4; i++) {
        const h = syntheticHistory(generateDay(`flat-${i}`, spec, venue), spec, venue, DATE);
        const rs = h.bars['5m'].map((b) => b.h - b.l);
        const med = [...rs].sort((a, b) => a - b)[rs.length >> 1]!;
        let run = 0;
        let worst = 0;
        for (const r of rs) {
          run = r < med * 0.25 ? run + 1 : 0;
          worst = Math.max(worst, run);
        }
        expect(worst).toBeLessThan(12);
      }
    }
  });
});
