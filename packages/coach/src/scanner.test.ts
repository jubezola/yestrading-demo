import { describe, expect, it } from 'vitest';
import { generateDay } from '@yestrading/engine';
import { VENUES, getInstrument } from '@yestrading/shared';
import { makeDay, ramp } from '../../engine/src/test-utils';
import { DayScanner, scanDay, signalOutcome, signalText } from './scanner';

const WIN = getInstrument('WINSIM');

describe('scanner de setups', () => {
  it('ORB: primeiro candle de 5 min de alta com corpo claro', () => {
    // 5 min subindo de 26.000 para 26.050 ticks, depois parado
    const prices = [...ramp(26_000, 26_050, 300), ...new Array(600).fill(26_050)];
    const sigs = scanDay(makeDay('WINSIM', prices), WIN, 899);
    const orb = sigs.find((s) => s.setupId === 'orb')!;
    expect(orb).toMatchObject({
      direction: 'long',
      step: 299,
      time: '09:05',
      trigger: 130_250,
      stop: 130_000,
    });
    expect(orb.target).toBe(130_250 + 10 * 250);
    expect(orb.rr).toBe(10);
  });

  it('red-to-green: abre abaixo do fechamento anterior e cruza com volume', () => {
    const day = makeDay('WINSIM', [
      ...ramp(25_900, 25_890, 1200),
      ...ramp(25_890, 25_990, 120),
      ...new Array(300).fill(25_990),
    ]);
    day.prevClose = 25_950;
    const vol = Int32Array.from(day.volume);
    for (let s = 1200; s < 1320; s++) vol[s] = 400; // volume forte no cruzamento
    const sig = scanDay({ ...day, volume: vol }, WIN, day.totalSteps - 1).find(
      (s) => s.setupId === 'red_to_green',
    );
    expect(sig).toBeDefined();
    expect(sig!.direction).toBe('long');
    expect(sig!.trigger).toBeGreaterThan(25_950 * 5);
    expect(sig!.stop).toBeLessThan(25_950 * 5);
  });

  it('não olha o futuro e respeita a geometria em pregões gerados', () => {
    for (const seed of ['scan-a', 'scan-b', 'scan-c']) {
      for (const sc of ['auto', 'trend_up', 'range'] as const) {
        const day = generateDay(seed, WIN, VENUES.B3_WIN, sc);
        const upTo = 4 * 3600;
        const sigs = scanDay(day, WIN, upTo);
        const changed = { ...day, last: Int32Array.from(day.last) };
        for (let s = upTo + 1; s < changed.last.length; s++)
          changed.last[s] = changed.last[s]! + 300;
        expect(scanDay(changed, WIN, upTo)).toEqual(sigs);
        for (const g of sigs) {
          expect(g.step % 60).toBe(59);
          expect(g.step).toBeLessThanOrEqual(upTo);
          const d = g.direction === 'long' ? 1 : -1;
          expect((g.trigger - g.stop) * d).toBeGreaterThan(0);
          expect((g.target - g.trigger) * d).toBeGreaterThan(0);
          expect(g.rr).toBeGreaterThanOrEqual(1);
          // reversão nunca promete alvo enorme contra uma tendência
          if (g.setupId === 'reversal') expect(g.rr).toBeLessThanOrEqual(4);
        }
      }
    }
  });

  it('incremental (minuto a minuto ou aos saltos) dá os mesmos sinais que o dia inteiro', () => {
    for (const seed of ['inc-a', 'inc-b']) {
      const day = generateDay(seed, WIN, VENUES.B3_WIN, 'trend_up');
      const all = scanDay(day, WIN, day.totalSteps - 1);
      for (const stride of [60, 37, 1000]) {
        const inc = new DayScanner(day, WIN);
        const got = [];
        for (let s = 0; s < day.totalSteps; s += stride) got.push(...inc.advance(s));
        got.push(...inc.advance(day.totalSteps - 1));
        expect(got).toEqual(all);
      }
      // repetir o mesmo passo não gera sinais de novo
      const inc = new DayScanner(day, WIN);
      inc.advance(3600);
      expect(inc.advance(3600)).toEqual([]);
    }
  });

  it('os setups de tendência aparecem em pregões gerados', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const day = generateDay(`scan-${i}`, WIN, VENUES.B3_WIN, i % 2 ? 'trend_up' : 'trend_down');
      for (const s of scanDay(day, WIN, day.totalSteps - 1)) seen.add(s.setupId);
    }
    for (const id of ['orb', 'pullback', 'vwap']) expect(seen).toContain(id);
  });

  it('resultado do sinal: alvo ou stop, o que vier primeiro', () => {
    const prices = [
      ...ramp(26_000, 26_050, 300),
      ...ramp(26_050, 26_020, 120),
      ...new Array(300).fill(26_020),
    ];
    const day = makeDay('WINSIM', prices);
    const orb = scanDay(day, WIN, 299).find((s) => s.setupId === 'orb')!;
    expect(signalOutcome(day, WIN, orb, day.totalSteps - 1)).toEqual({
      result: 'aberto',
      r: null,
      time: null,
    });
    const down = makeDay('WINSIM', [...ramp(26_000, 26_050, 300), ...ramp(26_050, 25_990, 60)]);
    expect(signalOutcome(down, WIN, orb, down.totalSteps - 1)).toMatchObject({
      result: 'stop',
      r: -1,
    });
  });

  it('apoio baixo: texto curto, sem critérios', () => {
    const prices = [...ramp(26_000, 26_050, 300), ...new Array(300).fill(26_050)];
    const orb = scanDay(makeDay('WINSIM', prices), WIN, 599)[0]!;
    expect(signalText(orb, 'alto')).toContain('Invalidação');
    expect(signalText(orb, 'baixo')).not.toContain('Critérios');
  });
});
