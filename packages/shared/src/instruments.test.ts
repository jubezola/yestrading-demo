import { describe, expect, it } from 'vitest';
import {
  INSTRUMENTS,
  VENUES,
  convertMinor,
  getInstrument,
  midRate,
  priceToTicksStrict,
  tickValue,
  tickValueMinor,
  ticksToPriceFor,
} from './index';

describe('instrumentos', () => {
  it('WINSIM: tick de 5 pts vale R$1,00', () => {
    expect(tickValue(getInstrument('WINSIM'))).toBeCloseTo(1.0, 10);
  });

  it('WDOSIM: tick de 0,5 vale R$5,00', () => {
    expect(tickValue(getInstrument('WDOSIM'))).toBeCloseTo(5.0, 10);
  });

  it('alavancagem ESMA dos CFDs', () => {
    const lev = Object.fromEntries(
      INSTRUMENTS.filter((i) => i.kind === 'cfd').map((i) => [i.cfdClass, i.maxLeverage]),
    );
    expect(lev).toEqual({ index: 20, fx_major: 30, stock: 5, crypto: 2 });
  });

  it('símbolos únicos e pregão válido', () => {
    const symbols = INSTRUMENTS.map((i) => i.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
    for (const i of INSTRUMENTS) expect(VENUES[i.venue]).toBeDefined();
  });

  it('fuso horário válido em todos os pregões', () => {
    for (const v of Object.values(VENUES)) {
      expect(() => new Intl.DateTimeFormat('pt-BR', { timeZone: v.timeZone })).not.toThrow();
    }
  });

  it('instrumento desconhecido lança erro', () => {
    expect(() => getInstrument('XYZ')).toThrow();
  });
});

describe('valores em unidades mínimas', () => {
  it('valor do tick é inteiro em centavos para todos os instrumentos', () => {
    for (const i of INSTRUMENTS) {
      const v = tickValueMinor(i);
      expect(Number.isInteger(v), i.symbol).toBe(true);
      expect(v).toBeGreaterThan(0);
    }
    expect(tickValueMinor(getInstrument('WINSIM'))).toBe(100);
    expect(tickValueMinor(getInstrument('FXCFD'))).toBe(100);
  });

  it('preço fora do tick é recusado', () => {
    expect(priceToTicksStrict(130_005, 5)).toBe(26_001);
    expect(priceToTicksStrict(130_003, 5)).toBeNull();
    expect(priceToTicksStrict(1.10001, 0.00001)).toBe(110_001);
    expect(priceToTicksStrict(Number.NaN, 1)).toBeNull();
    expect(ticksToPriceFor(110_001, getInstrument('FXCFD'))).toBe(1.10001);
  });
});

describe('câmbio', () => {
  it('cruzamentos consistentes e spread contra o cliente', () => {
    expect(midRate('EUR', 'USD')).toBeCloseTo(6 / 5.5, 12);
    const recv = convertMinor(10_000, 'USD', 'BRL');
    expect(recv.amount).toBe(Math.round(10_000 * 5.5 * 0.995));
    const pay = convertMinor(-10_000, 'USD', 'BRL');
    expect(pay.amount).toBe(Math.round(-10_000 * 5.5 * 1.005));
    expect(convertMinor(123, 'EUR', 'EUR')).toEqual({ amount: 123, spreadCost: 0, rate: 1 });
  });
});
