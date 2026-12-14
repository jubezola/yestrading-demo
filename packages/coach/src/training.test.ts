import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, type JournalRecord } from '@yestrading/shared';
import type { TradeFacts } from './detectors';
import { FOCUS } from './analysis';
import { CURRICULUM, gradeQuiz } from './curriculum';
import {
  LEVEL_QUIZ,
  achievements,
  cardFromQuiz,
  cardsFromErrors,
  drillProgress,
  evaluatePropChallenge,
  evaluateWellbeing,
  levelFromScore,
  newSchedule,
  processScore,
  proposePlan,
  readiness,
  reviewCard,
  supportLevel,
} from './training';

const MIN = 60_000;
let seq = 0;
function rec(p: Partial<JournalRecord> = {}): JournalRecord {
  const n = ++seq;
  return {
    id: `ses_${p.sessionId ?? 'a'}:T${n}`,
    sessionId: 'ses_a',
    tradeId: `T${n}`,
    accountId: 'acc_1',
    accountCurrency: 'BRL',
    symbol: 'WINSIM',
    instrumentCurrency: 'BRL',
    venueId: 'B3_WIN',
    seed: 's',
    direction: 'long',
    openAt: n * 30 * MIN,
    closeAt: n * 30 * MIN + 5 * MIN,
    durationSec: 300,
    exchangeHour: 10,
    exchangeWeekday: 2,
    entryQty: 1,
    avgEntry: 130_000,
    avgExit: 130_100,
    initialStop: 129_900,
    initialTarget: 130_200,
    stopAddedLate: false,
    grossAccountMinor: 102_00,
    costsAccountMinor: 2_00,
    netAccountMinor: 100_00,
    riskAccountMinor: 100_00,
    r: 1,
    grossR: 1.02,
    maeR: -0.2,
    mfeR: 1.2,
    maePoints: -20,
    mfePoints: 120,
    closeReason: 'target',
    setupId: 'orb',
    reason: 'rompimento',
    confidence: 4,
    emotion: 'calm',
    violations: [],
    adherent: true,
    lesson: '',
    screenshots: { entry: false, exit: false },
    ...p,
  };
}
const f = (r: JournalRecord, minutesFromOpen = 60, entryOrderType = 'market'): TradeFacts => ({
  trade: r,
  context: { minutesFromOpen } as TradeFacts['context'],
  trace: { tradeId: r.tradeId, stopChanges: [], adds: [], firstQty: 1, entryOrderType },
});

/** Amostra alternando ganhos de 2R e perdas de 1R: expectativa +0,5R. */
const sample = (n: number, p: Partial<JournalRecord> = {}) =>
  Array.from({ length: n }, (_, i) =>
    rec(
      i % 2
        ? { r: -1, grossR: -0.98, netAccountMinor: -100_00, ...p }
        : { r: 2, grossR: 2.02, netAccountMinor: 200_00, ...p },
    ),
  );

describe('semáforo de prontidão', () => {
  it('vermelho com amostra pequena, mesmo com bons números', () => {
    const r = readiness(sample(20), 20_000_00);
    expect(r.light).toBe('vermelho');
    expect(r.criteria.find((c) => c.id === 'sample')!.ok).toBe(false);
  });

  it('verde com 200 trades, expectativa significativa, aderência e drawdown dentro', () => {
    const r = readiness(sample(200), 1_000_000_00);
    expect(r.criteria.map((c) => c.ok)).toEqual([true, true, true, true]);
    expect(r.light).toBe('verde');
    expect(r.guidance[0]).toMatch(/0,5% por trade/);
    expect(r.guidance.join(' ')).toMatch(/fundos de índice/);
  });

  it('amarelo no caminho; vermelho quando um critério de parada aciona', () => {
    expect(readiness(sample(60), 1_000_000_00).light).toBe('amarelo');
    const stressed = readiness(sample(60, { emotion: 'anxious' }), 1_000_000_00);
    expect(stressed.stops.find((s) => s.id === 'stress')!.ok).toBe(true);
    expect(stressed.light).toBe('vermelho');
    const viol = readiness(
      sample(60, { violations: ['blocked_emotion'], adherent: false }),
      1_000_000_00,
    );
    expect(viol.stops.find((s) => s.id === 'violations')!.ok).toBe(true);
  });
});

describe('bem-estar', () => {
  const t = (openMin: number, closeMin: number, net: number, qty = 1) => ({
    openAt: openMin * MIN,
    closeAt: closeMin * MIN,
    netAccountMinor: net,
    entryQty: qty,
  });

  it('vingança em cadeia: pausa obrigatória com mensagem e recursos de ajuda', () => {
    const v = evaluateWellbeing({
      trades: [t(0, 5, -100), t(7, 9, -100), t(10, 12, -50)],
      activeMsSinceBreak: 0,
      localHour: 15,
    });
    expect(v.reasons).toEqual(['revenge_chain']);
    expect(v.pauseMinutes).toBe(15);
    expect(v.message).toMatch(/ICAD/);
    expect(v.message).toMatch(/Jogadores Anônimos/);
  });

  it('aumento de tamanho depois de 2 perdas seguidas bloqueia a ordem', () => {
    const trades = [t(0, 5, -100, 1), t(30, 35, -100, 2)];
    expect(
      evaluateWellbeing({ trades, pendingQty: 3, activeMsSinceBreak: 0, localHour: 15 }).reasons,
    ).toEqual(['size_after_losses']);
    expect(
      evaluateWellbeing({ trades, pendingQty: 2, activeMsSinceBreak: 0, localHour: 15 })
        .pauseMinutes,
    ).toBe(0);
  });

  it('sessão longa e madrugada', () => {
    const v = evaluateWellbeing({ trades: [], activeMsSinceBreak: 121 * MIN, localHour: 2 });
    expect(v.reasons).toEqual(['long_session', 'late_night']);
    expect(v.pauseMinutes).toBe(10);
    expect(
      evaluateWellbeing({ trades: [], activeMsSinceBreak: 0, localHour: 10 }).message,
    ).toBeNull();
  });
});

describe('processo, conquistas e drills', () => {
  it('score de processo ignora o lucro', () => {
    const good = sample(10).map((r) => f(r));
    expect(processScore(good, DEFAULT_PLAN)!.score).toBe(100);
    const bad = sample(10, {
      violations: ['blocked_emotion'],
      adherent: false,
      initialStop: null,
      r: null,
    }).map((r) => f(r));
    const s = processScore(bad, DEFAULT_PLAN)!;
    expect(s.adherence).toBe(0);
    expect(s.risk).toBe(0);
    expect(s.score).toBeLessThanOrEqual(20);
    expect(processScore([], DEFAULT_PLAN)).toBeNull();
  });

  it('conquistas só por disciplina, com progresso', () => {
    const list = sample(12).map((r) => f(r));
    const a = achievements(list, DEFAULT_PLAN);
    expect(a.find((x) => x.id === 'checklist_first')!.earned).toBe(true);
    expect(a.find((x) => x.id === 'plan_10')!.earned).toBe(true);
    expect(a.find((x) => x.id === 'stop_20')!.progress).toBe('12/20 (atual: 12)');
    expect(a.find((x) => x.id === 'sample_100')!.earned).toBe(false);
    expect(a.every((x) => !/lucro|ganh/i.test(x.label))).toBe(true);
  });

  it('drills: ORB, só limite, primeiros 5 min e stop 20×', () => {
    const orb = sample(10).map((r) => f(r));
    expect(drillProgress('orb_10', orb, DEFAULT_PLAN, new Set())).toMatchObject({
      done: 10,
      completed: true,
    });

    const s1 = [rec({ sessionId: 's1' }), rec({ sessionId: 's1' }), rec({ sessionId: 's1' })];
    expect(
      drillProgress(
        'limit_only',
        s1.map((r) => f(r, 60, 'limit')),
        DEFAULT_PLAN,
        new Set(['s1']),
      ).completed,
    ).toBe(true);
    expect(
      drillProgress(
        'limit_only',
        s1.map((r) => f(r, 60, 'market')),
        DEFAULT_PLAN,
        new Set(['s1']),
      ).done,
    ).toBe(0);
    expect(
      drillProgress(
        'limit_only',
        s1.map((r) => f(r, 60, 'limit')),
        DEFAULT_PLAN,
        new Set(),
      ).done,
    ).toBe(0);

    const early = [rec({ sessionId: 'x' }), rec({ sessionId: 'y' })];
    expect(
      drillProgress(
        'no_first_5',
        [f(early[0]!, 2), f(early[1]!, 30)],
        DEFAULT_PLAN,
        new Set(['x', 'y']),
      ).done,
    ).toBe(1);

    const streak = [
      ...sample(5).map((r) => f(r)),
      f(rec({ initialStop: null })),
      ...sample(3).map((r) => f(r)),
    ];
    expect(drillProgress('stop_20', streak, DEFAULT_PLAN, new Set()).done).toBe(3);
  });
});

describe('desafio de mesa proprietária', () => {
  const cfg = {
    accountId: 'acc_1',
    startedAt: 0,
    startBalanceMinor: 20_000_00,
    targetPct: 0.06,
    dailyLossPct: 0.02,
    maxDrawdownPct: 0.04,
  };
  it('aprovado ao bater a meta sem violar limites', () => {
    const r = evaluatePropChallenge(cfg, [
      { closeAt: 1, netAccountMinor: 600_00, day: 'd1' },
      { closeAt: 2, netAccountMinor: 700_00, day: 'd2' },
    ]);
    expect(r).toMatchObject({ status: 'aprovado', pnlMinor: 1300_00, days: 2 });
  });
  it('reprovado pela perda diária', () => {
    const r = evaluatePropChallenge(cfg, [
      { closeAt: 1, netAccountMinor: -250_00, day: 'd1' },
      { closeAt: 2, netAccountMinor: -200_00, day: 'd1' },
    ]);
    expect(r.status).toBe('reprovado');
    expect(r.reason).toMatch(/limite diário/);
  });
  it('reprovado pelo drawdown desde o pico', () => {
    const r = evaluatePropChallenge(cfg, [
      { closeAt: 1, netAccountMinor: 500_00, day: 'd1' },
      { closeAt: 2, netAccountMinor: -350_00, day: 'd2' },
      { closeAt: 3, netAccountMinor: -350_00, day: 'd3' },
      { closeAt: 4, netAccountMinor: -150_00, day: 'd4' },
    ]);
    expect(r.status).toBe('reprovado');
    expect(r.maxDrawdownMinor).toBe(850_00);
  });
});

describe('apoio, onboarding, flashcards e quiz', () => {
  it('apoio diminui com bom processo', () => {
    expect(supportLevel(sample(10)).level).toBe('alto');
    expect(supportLevel(sample(120)).level).toBe('baixo');
    expect(supportLevel(sample(40, { violations: ['avoid_window'] })).level).toBe('alto');
  });

  it('nível pelo quiz e plano inicial proposto', () => {
    expect(LEVEL_QUIZ).toHaveLength(6);
    expect(levelFromScore(1)).toBe('iniciante');
    expect(levelFromScore(4)).toBe('intermediário');
    expect(levelFromScore(6)).toBe('avançado');
    const p = proposePlan('iniciante');
    expect(p).toMatchObject({
      riskPerTradePct: 0.005,
      minRR: 2,
      maxTradesPerDay: 5,
      disciplineMode: true,
    });
    expect(p.setups).toEqual(['orb', 'pullback']);
  });

  it('SM-2: erro volta amanhã, acertos espaçam', () => {
    const day = 86_400_000;
    let s = newSchedule(0);
    s = reviewCard(s, 5, 0);
    expect(s).toMatchObject({ interval: 1, reps: 1, due: day });
    s = reviewCard(s, 4, day);
    expect(s.interval).toBe(6);
    s = reviewCard(s, 4, 7 * day);
    expect(s.interval).toBeGreaterThan(6);
    const lapse = reviewCard(s, 1, 30 * day);
    expect(lapse).toMatchObject({ interval: 1, reps: 0, due: 31 * day });
    expect(lapse.ease).toBeGreaterThanOrEqual(1.3);
  });

  it('cartões a partir dos erros do próprio usuário e das perguntas erradas', () => {
    const cards = cardsFromErrors(
      [f(rec({ initialStop: null, r: null, netAccountMinor: -50_00 }))],
      DEFAULT_PLAN,
      FOCUS,
    );
    const c = cards.find((x) => x.key === 'erro:no_stop')!;
    expect(c.front).toMatch(/Situação real \(T\d+\)/);
    expect(c.back).toContain(FOCUS.no_stop);
    expect(cardFromQuiz(LEVEL_QUIZ[0]!).back).toMatch(/\+2,5R/);
  });

  it('currículo com 6 módulos e correção de quiz', () => {
    expect(CURRICULUM.map((m) => m.id)).toEqual([
      'fundamentos',
      'ordens',
      'risco',
      'setups',
      'psicologia',
      'custos-impostos',
    ]);
    for (const m of CURRICULUM)
      for (const q of m.quiz) expect(q.answer).toBeLessThan(q.options.length);
    const mod = CURRICULUM[2]!;
    const right = mod.quiz.map((q) => q.answer);
    expect(gradeQuiz(mod, right)).toMatchObject({ correct: 4, passed: true, wrong: [] });
    const g = gradeQuiz(mod, [right[0]!, right[1]!, 9, 9]);
    expect(g).toMatchObject({ correct: 2, passed: false });
    expect(g.wrong).toHaveLength(2);
  });
});
