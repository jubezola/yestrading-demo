import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { VENUES, getInstrument, zonedTimeToEpoch } from '@yestrading/shared';
import { createRng } from '../rng';
import { SimSession } from '../broker/session';
import { dayFromBars, intrabarPath, parseOhlcvCsv, parseNumber, replayDays } from './replay';

const WIN = getInstrument('WINSIM');
const B3 = VENUES.B3_WIN;
const SP = 'America/Sao_Paulo';

describe('leitura de CSV', () => {
  it('números em pt-BR e en', () => {
    expect(parseNumber('130.250,50', true)).toBe(130250.5);
    expect(parseNumber('130,250.50', false)).toBe(130250.5);
    expect(parseNumber('abc', false)).toBeNaN();
  });

  it('separado por vírgula, o ponto é sempre decimal (volume inteiro no fim)', () => {
    const csv =
      'time,open,high,low,close,volume\n2026-01-05T10:00:00Z,101.25,102.50,100.75,101.25,1500';
    expect(parseOhlcvCsv(csv, 'UTC').bars[0]).toMatchObject({ o: 101.25, h: 102.5, l: 100.75 });
  });

  it('TradingView: unix em segundos, com fuso', () => {
    const t0 = zonedTimeToEpoch('2026-11-27', '09:00', SP) / 1000;
    const csv = `time,open,high,low,close,Volume\n${t0},130000,130100,129950,130050,1200\n${t0 + 60},130050,130200,130000,130150,900\n`;
    const r = parseOhlcvCsv(csv, 'UTC');
    expect(r.format).toBe('tradingview');
    expect(r.hasZone).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.intervalSec).toBe(60);
    expect(r.bars[0]).toEqual({
      t: t0 * 1000,
      o: 130000,
      h: 130100,
      l: 129950,
      c: 130050,
      v: 1200,
    });
  });

  it('MetaTrader: separado por tab, data com pontos, fuso informado', () => {
    const csv =
      '<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>\n' +
      '2026.11.27\t09:00:00\t130000\t130100\t129950\t130050\t300\t0\t1\n' +
      '2026.11.27\t09:01:00\t130050\t130200\t130000\t130150\t250\t0\t1\n';
    const r = parseOhlcvCsv(csv, SP);
    expect(r.format).toBe('metatrader');
    expect(r.hasZone).toBe(false);
    expect(r.warnings.join(' ')).toMatch(/America\/Sao_Paulo/);
    expect(r.bars[0]!.t).toBe(zonedTimeToEpoch('2026-11-27', '09:00', SP));
    expect(r.bars[1]!.v).toBe(250);
  });

  it('Profit: ponto e vírgula, decimal com vírgula, data DD/MM/AAAA, mais recente primeiro', () => {
    const csv =
      'Ativo;Data;Hora;Abertura;Máximo;Mínimo;Fechamento;Volume;Quantidade\n' +
      'WINZ26;27/11/2026;09:01:00;130.050,00;130.200,00;130.000,00;130.150,00;1.234.567,00;250\n' +
      'WINZ26;27/11/2026;09:00:00;130.000,00;130.100,00;129.950,00;130.050,00;2.345.678,00;300\n';
    const r = parseOhlcvCsv(csv, SP);
    expect(r.format).toBe('profit');
    expect(r.errors).toEqual([]);
    expect(r.bars.map((b) => b.o)).toEqual([130000, 130050]); // ordenado
    expect(r.bars[0]!.t).toBe(zonedTimeToEpoch('2026-11-27', '09:00', SP));
  });

  it('aceita arquivo com BOM UTF-8 (Excel)', () => {
    const r = parseOhlcvCsv('﻿date,open,high,low,close\n2026-11-27 09:00,100,110,90,105\n', SP);
    expect(r.errors).toEqual([]);
    expect(r.bars).toHaveLength(1);
  });

  it('valida OHLC inconsistente, data inválida e cabeçalho', () => {
    const r = parseOhlcvCsv(
      'date,open,high,low,close\n2026-11-27 09:00,100,90,80,95\nontem,100,110,90,105\n',
      SP,
    );
    expect(r.bars).toHaveLength(0);
    expect(r.errors[0]).toMatch(/linha 2: OHLC inconsistente/);
    expect(r.errors[1]).toMatch(/linha 3: data\/hora inválida/);
    expect(parseOhlcvCsv('a,b\n1,2\n', SP).errors[0]).toMatch(/Cabeçalho não reconhecido/);
  });
});

describe('caminho intrabarra (ponte browniana)', () => {
  it('abre em O, fecha em C, toca H e L e não sai da faixa', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 10_000 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 0, max: 50 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 4, max: 300 }),
        fc.string(),
        (base, up, down, fo, fc2, n, seed) => {
          const h = base + up;
          const l = base - down;
          const o = Math.round(l + (h - l) * fo);
          const c = Math.round(l + (h - l) * fc2);
          const p = intrabarPath(o, h, l, c, n, createRng(seed));
          expect(p).toHaveLength(n);
          expect(p[0]).toBe(o);
          expect(p[n - 1]).toBe(c);
          expect(Math.max(...p)).toBe(h);
          expect(Math.min(...p)).toBe(l);
          expect(p.every(Number.isInteger)).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('pregão a partir das barras', () => {
  // 30 barras de 1 min (09:00–09:29) e uma barra do dia anterior
  const open = zonedTimeToEpoch('2026-11-27', '09:00', SP);
  const prev = { t: open - 86_400_000, o: 129_000, h: 129_500, l: 128_800, c: 129_400, v: 10 };
  const bars = Array.from({ length: 30 }, (_, i) => {
    const o = 130_000 + i * 20;
    return { t: open + i * 60_000, o, h: o + 50, l: o - 25, c: o + 20, v: 600 };
  });

  it('cada minuto respeita o OHLC, volume preservado e o futuro não é usado', () => {
    const { day, warnings, dataEndStep } = dayFromBars([prev, ...bars], '2026-11-27', WIN, B3, 's');
    expect(day.totalSteps).toBe(B3 ? (18 * 60 + 25 - 9 * 60) * 60 : 0);
    for (let i = 0; i < bars.length; i++) {
      const seg = Array.from(day.last.slice(i * 60, i * 60 + 60));
      const b = bars[i]!;
      expect(seg[0]).toBe(b.o / 5);
      expect(seg[59]).toBe(b.c / 5);
      expect(Math.max(...seg)).toBe(b.h / 5);
      expect(Math.min(...seg)).toBe(b.l / 5);
      expect(Array.from(day.volume.slice(i * 60, i * 60 + 60)).reduce((a, x) => a + x, 0)).toBe(
        600,
      );
    }
    expect(dataEndStep).toBe(30 * 60 - 1);
    expect(warnings.join(' ')).toMatch(/acabam antes do fechamento/);
    expect(day.prevClose).toBe(129_400 / 5);
    expect(day.prevHigh).toBe(129_500 / 5);
    expect(day.calendar).toEqual([]);
    // determinístico
    expect(Array.from(dayFromBars(bars, '2026-11-27', WIN, B3, 's').day.last)).toEqual(
      Array.from(dayFromBars(bars, '2026-11-27', WIN, B3, 's').day.last),
    );
    // mudar uma barra futura não muda as anteriores
    const changed = bars.map((b, i) => (i === 20 ? { ...b, h: b.h + 500 } : b));
    const a = dayFromBars(bars, '2026-11-27', WIN, B3, 's').day.last.slice(0, 20 * 60);
    const b2 = dayFromBars(changed, '2026-11-27', WIN, B3, 's').day.last.slice(0, 20 * 60);
    expect(Array.from(b2)).toEqual(Array.from(a));
  });

  it('opera sobre o replay com a corretora real', () => {
    const { day } = dayFromBars(bars, '2026-11-27', WIN, B3, 's');
    const s = new SimSession(
      { seed: 's', symbol: 'WINSIM', accountCurrency: 'BRL', openingBalanceMinor: 20_000_00 },
      { day },
    );
    s.apply({ type: 'place', order: { side: 'buy', type: 'market', qty: 1 } });
    s.advance(29 * 60);
    s.apply({ type: 'flatten' });
    expect(s.trades).toHaveLength(1);
    expect(s.trades[0]!.grossMinor).not.toBe(0);
  });

  it('dias presentes no arquivo e erro sem barras no pregão', () => {
    expect(replayDays([prev, ...bars], B3)).toEqual([
      { date: '2026-11-26', bars: 1, firstTime: '09:00', lastTime: '09:00' },
      { date: '2026-11-27', bars: 30, firstTime: '09:00', lastTime: '09:29' },
    ]);
    expect(() => dayFromBars(bars, '2026-11-28', WIN, B3, 's')).toThrow(/Nenhuma barra/);
  });
});
