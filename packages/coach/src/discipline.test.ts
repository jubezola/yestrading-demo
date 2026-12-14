import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, type Checklist } from '@yestrading/shared';
import { checkEntry, evaluateAdherence, type EntryContext } from './discipline';

const checklist: Checklist = {
  setupId: 'pullback',
  reason: 'recuo na EMA 20',
  confidence: 4,
  emotion: 'calm',
};

const base: EntryContext = {
  plan: DEFAULT_PLAN,
  symbol: 'WINSIM',
  entry: 130_000,
  stop: 129_700,
  target: 130_600,
  riskAccountMinor: 180_00,
  equityMinor: 20_000_00,
  checklist,
  step: 3600,
  flattenStep: 33_000,
  exchangeTime: '10:00',
  calendarSteps: [],
  tradeNumber: 1,
};

describe('regras do plano numa entrada', () => {
  it('entrada dentro do plano passa em tudo', () => {
    const items = checkEntry(base);
    expect(items.every((i) => i.ok)).toBe(true);
    expect(evaluateAdherence(base, { stopAddedLate: false })).toEqual([]);
  });

  it('detecta cada violação', () => {
    const bad: EntryContext = {
      ...base,
      symbol: 'BTCCFD',
      target: 130_300, // R:R 1 < 1,5
      riskAccountMinor: 500_00, // 2,5% > 1%
      checklist: { ...checklist, emotion: 'fomo' },
      step: 120, // primeiros 5 min
      calendarSteps: [60],
      tradeNumber: 11,
    };
    const v = evaluateAdherence(bad, { stopAddedLate: true });
    expect(v.sort()).toEqual(
      [
        'rr_below_min',
        'risk_above_plan',
        'market_not_in_plan',
        'blocked_emotion',
        'opening_window',
        'event_window',
        'over_max_trades',
        'stop_late',
      ].sort(),
    );
  });

  it('sem stop, sem checklist no modo disciplina, perto da zeragem e em janela proibida', () => {
    const v = evaluateAdherence(
      {
        ...base,
        stop: null,
        riskAccountMinor: null,
        checklist: null,
        step: 32_500,
        exchangeTime: '12:30',
        plan: { ...DEFAULT_PLAN, avoidWindows: [{ start: '12:00', end: '13:30' }] },
      },
      { stopAddedLate: false },
    );
    expect(v.sort()).toEqual(
      ['avoid_window', 'checklist_missing', 'closing_window', 'no_stop'].sort(),
    );
  });

  it('fora do modo disciplina, checklist ausente não é violação', () => {
    const v = evaluateAdherence(
      { ...base, checklist: null, plan: { ...DEFAULT_PLAN, disciplineMode: false } },
      { stopAddedLate: false },
    );
    expect(v).toEqual([]);
  });
});

describe('stack de tempos gráficos na entrada', () => {
  const stack = (allowed: 'long' | 'short' | 'both' | 'none') => ({ allowed, title: 'teste' });
  const rule = (c: EntryContext) => checkEntry(c).find((i) => i.id === 'against_timeframes');

  it('compra a favor passa; compra contra (ou com 1D e 4H em conflito) vira violação', () => {
    expect(rule({ ...base, side: 'long', stack: stack('long') })?.ok).toBe(true);
    expect(rule({ ...base, side: 'long', stack: stack('both') })?.ok).toBe(true);
    expect(rule({ ...base, side: 'long', stack: stack('short') })?.ok).toBe(false);
    expect(rule({ ...base, side: 'short', stack: stack('none') })?.ok).toBe(false);
    expect(
      evaluateAdherence({ ...base, side: 'long', stack: stack('short') }, { stopAddedLate: false }),
    ).toEqual(['against_timeframes']);
  });

  it('sem leitura do stack ou com a regra desligada no plano, não avalia', () => {
    expect(rule(base)).toBeUndefined();
    expect(
      rule({
        ...base,
        plan: { ...DEFAULT_PLAN, followTimeframeStack: false },
        side: 'long',
        stack: stack('short'),
      }),
    ).toBeUndefined();
  });
});
