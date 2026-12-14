import { describe, expect, it } from 'vitest';
import { readTrend, sideAllowed, stackVerdict, type TfReading, type TfTrend } from './mtf';

const line = (step: number, n = 40) =>
  Array.from({ length: n }, (_, i) => ({
    h: 100 + i * step + 1,
    l: 100 + i * step - 1,
    c: 100 + i * step,
  }));

const r = (d1: TfTrend | null, h4: TfTrend | null, m15: TfTrend | null, m5: TfTrend | null) =>
  (
    [
      ['1D', d1],
      ['4H', h4],
      ['15m', m15],
      ['5m', m5],
    ] as const
  ).map(([tf, trend]): TfReading => ({
    tf,
    trend,
    slopeAtr: null,
    ema21: null,
    close: null,
    bars: 40,
  }));

describe('tendência de um tempo gráfico', () => {
  it('alta, baixa, lateral e sem dados', () => {
    expect(readTrend(line(1)).trend).toBe('alta');
    expect(readTrend(line(-1)).trend).toBe('baixa');
    expect(readTrend(line(0)).trend).toBe('lateral');
    expect(readTrend(line(1, 26)).trend).toBeNull();
  });

  it('subindo, mas com o preço abaixo da EMA, não é alta', () => {
    const bars = line(1);
    bars[bars.length - 1] = { h: 101, l: 99, c: 100 };
    expect(readTrend(bars).trend).toBe('lateral');
  });
});

describe('veredito do stack', () => {
  it('tudo alinhado: só compra', () => {
    const v = stackVerdict(r('alta', 'alta', 'alta', 'alta'));
    expect(v).toMatchObject({ level: 'alinhado', allowed: 'long', strength: 'forte', agreeing: 4 });
    expect(sideAllowed(v, 'long')).toBe(true);
    expect(sideAllowed(v, 'short')).toBe(false);
  });

  it('15m contra 1D/4H é correção: viés mantido, espera', () => {
    const v = stackVerdict(r('baixa', 'baixa', 'alta', 'alta'));
    expect(v).toMatchObject({ level: 'pullback', allowed: 'short' });
    expect(v.title).toContain('venda');
  });

  it('gatilho do 5m ainda não veio', () => {
    expect(stackVerdict(r('alta', 'alta', 'alta', 'baixa')).level).toBe('aguardar_gatilho');
    expect(stackVerdict(r('alta', 'alta', 'lateral', 'alta')).level).toBe('aguardar_gatilho');
  });

  it('1D e 4H em direções opostas: nenhum lado', () => {
    const v = stackVerdict(r('alta', 'baixa', 'alta', 'alta'));
    expect(v).toMatchObject({ level: 'conflito', allowed: 'none' });
    expect(sideAllowed(v, 'long')).toBe(false);
    expect(sideAllowed(v, 'short')).toBe(false);
  });

  it('um dos maiores lateral: viés fraco do outro', () => {
    const v = stackVerdict(r('lateral', 'baixa', 'baixa', 'baixa'));
    expect(v).toMatchObject({ allowed: 'short', strength: 'fraco', level: 'alinhado' });
    expect(v.detail).toContain('metade da mão');
  });

  it('1D e 4H laterais: os dois lados, nos extremos', () => {
    expect(stackVerdict(r('lateral', 'lateral', 'alta', 'alta'))).toMatchObject({
      level: 'lateral',
      allowed: 'both',
    });
  });

  it('sem dados nos maiores', () => {
    expect(stackVerdict(r(null, null, 'alta', 'alta')).level).toBe('sem_dados');
  });
});
