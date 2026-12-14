import { describe, expect, it } from 'vitest';
import { analyze } from './analyze';
import { Limits } from './risk/limits';
import { breakout, config, FREE, hammerPullback, uptrend } from './test-utils';

const statuses = (side: ReturnType<typeof analyze>[number]) =>
  Object.fromEntries(side.checks.map((c) => [c.criterion, c.status]));

describe('analisar (só leitura)', () => {
  const candles = hammerPullback(breakout(uptrend())).candles;

  it('setup completo: tudo cumprido na compra e a conta do tamanho aparece', () => {
    const [compra, venda] = analyze(candles, config({ market: FREE }));
    expect(statuses(compra!)).toMatchObject({
      Estrutura: 'cumprido',
      Rompimento: 'cumprido',
      Pullback: 'cumprido',
      Gatilho: 'cumprido',
      '1:2 líquido': 'cumprido',
      'Limites diários': 'não verificável',
    });
    expect(compra!.levels!.sizing).toContain('de risco');
    expect(statuses(venda!)).toMatchObject({ Estrutura: 'falha', Gatilho: 'falha' });
    expect(venda!.levels).toBeNull();
  });

  it('com custos reais o 1:2 líquido falha e uma paragem aparece nos limites', () => {
    const cfg = config();
    const limits = new Limits(cfg.capital, cfg.risk, cfg.timeZone);
    limits.state.manualHalt = true;
    const [compra] = analyze(candles, cfg, limits);
    expect(statuses(compra!)).toMatchObject({
      '1:2 líquido': 'falha',
      'Limites diários': 'falha',
    });
  });

  it('nunca manda comprar ou vender', () => {
    const text = JSON.stringify(analyze(candles, config({ market: FREE })));
    expect(text).not.toMatch(/\b(compre|venda agora|vende já|recomend)/i);
  });
});
