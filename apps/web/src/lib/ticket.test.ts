import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN } from '@yestrading/shared';
import type { EntryContext } from '@yestrading/coach';
import { newlyFailing } from './ticket';

const base: EntryContext = {
  plan: { ...DEFAULT_PLAN, riskPerTradePct: 0.0075 },
  symbol: 'WINSIM',
  entry: 140_440,
  stop: 140_360,
  target: 140_600,
  riskAccountMinor: 144_00,
  equityMinor: 20_000_00,
  checklist: { setupId: 'pullback', reason: 'recuo na EMA', confidence: 4, emotion: 'calm' },
  step: 3 * 3600,
  flattenStep: 33_000,
  exchangeTime: '12:00',
  calendarSteps: [],
  tradeNumber: 1,
};

describe('checklist com o mercado andando (ordem a mercado)', () => {
  it('nada mudou: envia', () => {
    expect(newlyFailing(base, base)).toEqual([]);
  });

  it('o preço subiu: risco passa do plano e R:R cai abaixo do mínimo → não envia', () => {
    // mesmos 9 contratos, entrada 10 pontos acima: risco R$ 162 > R$ 150; R:R 150/90 ≈ 1,67 ainda ok
    const now = { ...base, entry: 140_450, riskAccountMinor: 162_00 };
    expect(newlyFailing(base, now)).toEqual(['Risco até 0,75% do patrimônio']);
    const worse = { ...base, entry: 140_500, riskAccountMinor: 252_00 };
    expect(newlyFailing(base, worse)).toEqual([
      'R:R de pelo menos 1,5',
      'Risco até 0,75% do patrimônio',
    ]);
  });

  it('regra que já falhava na revisão (e o usuário aceitou) não bloqueia de novo', () => {
    const before = { ...base, riskAccountMinor: 200_00 };
    expect(newlyFailing(before, { ...before, entry: 140_450 })).toEqual([]);
  });
});
