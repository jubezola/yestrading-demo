import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, type JournalRecord } from '@yestrading/shared';
import type { MarketContext } from './context';
import { detectErrors, type DetectorId, type TradeFacts } from './detectors';
import { analyzeTrade, buildDebrief } from './analysis';

const MIN = 60_000;
let seq = 0;

/** Trade sintético do diário: padrão "bom" (com stop, no plano, ganho de 1R). */
function rec(p: Partial<JournalRecord> = {}): JournalRecord {
  const n = ++seq;
  return {
    id: `ses_a:T${n}`,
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

const ctx = (p: Partial<MarketContext> = {}): MarketContext => ({
  step: 3600,
  time: '10:00',
  price: 130_000,
  atr: 100,
  ema9: 129_990,
  ema21: 129_980,
  emaSlopeAtr: 0.3,
  trend: 'alta',
  higherTfTrend: 'alta',
  structure: 'topos e fundos ascendentes',
  vwap: 129_950,
  vwapDistAtr: 0.5,
  aboveVwap: true,
  relVolume: 1.1,
  lastBarRangeAtr: 1,
  timeBucket: 'manhã',
  minutesFromOpen: 60,
  minutesToFlatten: 400,
  dayHigh: 130_050,
  dayLow: 129_800,
  levels: [],
  nextEvent: null,
  lastEvent: null,
  ...p,
});

const facts = (
  r: JournalRecord,
  c: MarketContext | null = ctx(),
  trace: TradeFacts['trace'] = null,
): TradeFacts => ({
  trade: r,
  context: c,
  trace,
});
const ids = (fs: TradeFacts[]) => detectErrors(fs, DEFAULT_PLAN).map((f) => f.detector);
const only = (fs: TradeFacts[], d: DetectorId) =>
  detectErrors(fs, DEFAULT_PLAN).filter((f) => f.detector === d);

describe('detectores com logs sintéticos', () => {
  it('trade limpo não dispara nada', () => {
    expect(ids([facts(rec())])).toEqual([]);
  });

  it('sem stop', () => {
    const f = only(
      [facts(rec({ initialStop: null, r: null, grossR: null, netAccountMinor: -50_00 }))],
      'no_stop',
    );
    expect(f).toHaveLength(1);
    expect(f[0]!.costAccountMinor).toBe(50_00);
  });

  it('stop afastado e removido (rastro do replay)', () => {
    const trace = {
      tradeId: 'T1',
      firstQty: 1,
      entryOrderType: 'market',
      adds: [],
      stopChanges: [
        { step: 10, from: 1, to: 0, away: true, removed: false },
        { step: 20, from: 0, to: null, away: true, removed: true },
      ],
    };
    const out = ids([facts(rec({ r: -2, netAccountMinor: -200_00 }), ctx(), trace)]);
    expect(out).toContain('stop_moved_away');
    expect(out).toContain('stop_removed');
  });

  it('revenge: entrada 2 min depois de uma perda, com tamanho maior', () => {
    const loss = rec({ r: -1, netAccountMinor: -100_00, closeReason: 'stop' });
    const next = rec({
      openAt: loss.closeAt + 2 * MIN,
      closeAt: loss.closeAt + 6 * MIN,
      entryQty: 3,
      r: -1,
      netAccountMinor: -300_00,
    });
    const f = only([facts(next), facts(loss)], 'revenge');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('alta');
    expect(f[0]!.tradeIds).toEqual([loss.tradeId, next.tradeId]);
    expect(f[0]!.facts.minutosDepoisDaPerda).toBe(2);
    // 10 minutos depois não é revenge
    const later = rec({ openAt: loss.closeAt + 10 * MIN, closeAt: loss.closeAt + 12 * MIN });
    expect(only([facts(loss), facts(later)], 'revenge')).toHaveLength(0);
  });

  it('overtrading: trades além do limite do plano', () => {
    const plan = { ...DEFAULT_PLAN, maxTradesPerDay: 2 };
    const ts = [rec(), rec(), rec({ r: -1, netAccountMinor: -100_00 })].map((r) => facts(r));
    const f = detectErrors(ts, plan).filter((x) => x.detector === 'overtrading');
    expect(f).toHaveLength(1);
    expect(f[0]!.costR).toBe(1);
  });

  it('fora do playbook e violação do checklist', () => {
    const out = ids([facts(rec({ setupId: null, violations: ['blocked_emotion', 'no_stop'] }))]);
    expect(out).toContain('off_playbook');
    const pv = only(
      [facts(rec({ violations: ['blocked_emotion', 'opening_window'] }))],
      'plan_violation',
    );
    expect(pv[0]!.facts.violacoes).toBe(2);
  });

  it('FOMO: entrada esticada da EMA ou logo depois de barra de expansão', () => {
    expect(ids([facts(rec(), ctx({ price: 130_200, ema21: 130_000, atr: 100 }))])).toContain(
      'chase',
    );
    expect(ids([facts(rec(), ctx({ lastBarRangeAtr: 2.5 }))])).toContain('chase');
    expect(ids([facts(rec(), ctx({ price: 130_050, ema21: 130_000 }))])).not.toContain('chase');
  });

  it('saída cedo de um vencedor: capturou menos de 40% do MFE', () => {
    const f = only([facts(rec({ grossR: 0.5, r: 0.48, mfeR: 2.5 }))], 'early_exit');
    expect(f).toHaveLength(1);
    expect(f[0]!.costKind).toBe('oportunidade');
    expect(f[0]!.facts.capturaPct).toBe(20);
    // oportunidade = min(MFE, R:R do plano) − bruto = 1,5 − 0,5
    expect(f[0]!.costR).toBe(1);
  });

  it('segurou o perdedor: duração muito acima da mediana dos vencedores', () => {
    const wins = [rec(), rec(), rec()];
    const loser = rec({ durationSec: 1800, r: -1, netAccountMinor: -100_00 });
    expect(
      only(
        [...wins, loser].map((r) => facts(r)),
        'held_loser',
      ),
    ).toHaveLength(1);
  });

  it('preço médio em perdedor', () => {
    const trace = {
      tradeId: 'T1',
      firstQty: 1,
      entryOrderType: 'market',
      stopChanges: [],
      adds: [{ step: 30, qty: 2, price: 25_990, underwater: true }],
    };
    expect(ids([facts(rec({ r: -1.5, netAccountMinor: -150_00 }), ctx(), trace)])).toContain(
      'averaging_down',
    );
  });

  it('contra a tendência do 5 min, almoço, antes de evento e perto da zeragem', () => {
    const out = ids([
      facts(
        rec({ direction: 'short' }),
        ctx({
          higherTfTrend: 'alta',
          timeBucket: 'almoço',
          nextEvent: { name: 'Copom (fictício)', time: '12:05', minutes: 3 },
          minutesToFlatten: 10,
        }),
      ),
    ]);
    expect(out).toEqual(
      expect.arrayContaining(['counter_trend', 'lunch_window', 'pre_event', 'near_close']),
    );
  });
});

describe('debrief e pós-trade', () => {
  it('3 erros mais caros, ponto forte e foco', () => {
    seq = 100;
    const a = rec({
      initialStop: null,
      r: null,
      grossR: null,
      netAccountMinor: -250_00,
      violations: ['no_stop'],
    });
    const b = rec({ r: -2, netAccountMinor: -200_00, setupId: null });
    const c = rec({ r: 1.5, netAccountMinor: 150_00 });
    const d = buildDebrief(
      'Dia',
      [a, b, c].map((r) => facts(r)),
      DEFAULT_PLAN,
      'BRL',
    );
    expect(d.n).toBe(3);
    expect(d.netAccountMinor).toBe(-300_00);
    expect(d.totalR).toBe(-0.5);
    expect(d.topErrors[0]!.detector).toBe('off_playbook');
    expect(d.topErrors.map((e) => e.detector)).toContain('no_stop');
    expect(d.focus).toMatch(/setups do plano/);
    expect(d.strength).toContain('rendeu +1,5R em 1 trade');
    expect(d.text).toContain('Foco para amanhã');
  });

  it('pós-trade: eficiência = bruto ÷ MFE e texto com contrafactuais', () => {
    const r = rec({ grossR: 0.6, mfeR: 2, r: 0.58, netAccountMinor: 58_00, closeReason: 'manual' });
    const a = analyzeTrade(
      {
        ...facts(r),
        trade: r,
        exitContext: null,
        entryTime: '10:00',
        exitTime: '10:05',
        counterfactuals: [
          {
            rule: { kind: 'plan_target', minRR: 1.5 },
            label: 'Stop inicial e alvo no R:R mínimo do plano',
            applicable: true,
            exitTime: '10:20',
            exitPrice: 130_150,
            exitReason: 'alvo',
            stop: 129_900,
            target: 130_150,
            points: 150,
            netAccountMinor: 148_00,
            r: 1.48,
            deltaAccountMinor: 90_00,
            deltaR: 0.9,
          },
        ],
      },
      DEFAULT_PLAN,
    );
    expect(a.exitEfficiency).toBe(0.3);
    expect(a.findings.map((f) => f.detector)).toContain('early_exit');
    expect(a.text).toContain('Eficiência da saída: 30%');
    expect(a.text).toContain('+1,48R');
  });

  it('debrief vazio', () => {
    expect(buildDebrief('Semana', [], DEFAULT_PLAN, 'EUR').text).toMatch(/nenhum trade/);
  });
});
