import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createRng } from './rng';

const take = (seed: string, n: number) => {
  const r = createRng(seed);
  return Array.from({ length: n }, () => r.next());
};

describe('rng determinístico', () => {
  it('mesma seed => mesma sequência (propriedade)', () => {
    fc.assert(
      fc.property(fc.string(), (seed) => {
        expect(take(seed, 50)).toEqual(take(seed, 50));
      }),
    );
  });

  it('seeds diferentes divergem', () => {
    expect(take('2026-11-28', 10)).not.toEqual(take('2026-11-29', 10));
  });

  it('valores de referência estáveis entre plataformas (golden)', () => {
    // Se este snapshot mudar, sessões gravadas deixam de ser reproduzíveis: só aceite com ADR.
    expect(take('yes', 5).map((x) => x.toFixed(12))).toMatchSnapshot();
  });

  it('retomar pelo estado continua a mesma sequência', () => {
    const a = createRng('retomar');
    for (let i = 0; i < 100; i++) a.next();
    const b = createRng(a.state());
    const fromB = Array.from({ length: 20 }, () => b.next());
    const fromA = Array.from({ length: 20 }, () => a.next());
    expect(fromB).toEqual(fromA);
  });

  it('uniforme em [0,1) com média ≈ 0,5', () => {
    const r = createRng('media');
    const n = 100_000;
    let sum = 0;
    let min = 1;
    let max = 0;
    for (let i = 0; i < n; i++) {
      const x = r.next();
      sum += x;
      min = Math.min(min, x);
      max = Math.max(max, x);
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThan(1);
    expect(sum / n).toBeCloseTo(0.5, 2);
  });

  it('normal com média ≈ 0 e desvio ≈ 1', () => {
    const r = createRng('normal');
    const n = 100_000;
    const xs = Array.from({ length: n }, () => r.normal());
    const mean = xs.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(Math.abs(sd - 1)).toBeLessThan(0.02);
  });

  it('int respeita os limites', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        (min, span) => {
          const r = createRng(`${min}:${span}`);
          for (let i = 0; i < 20; i++) {
            const x = r.int(min, min + span);
            expect(x).toBeGreaterThanOrEqual(min);
            expect(x).toBeLessThanOrEqual(min + span);
          }
        },
      ),
    );
    expect(() => createRng('x').int(5, 1)).toThrow(RangeError);
  });
});
