import { describe, expect, it } from 'vitest';
import { generateDay } from '@yestrading/engine';
import { VENUES, getInstrument, tradingPlanSchema } from '@yestrading/shared';
import { makeDay, ramp } from '../../engine/src/test-utils';
import { missedInSession, summarizeMissed } from './missed';

const WIN = getInstrument('WINSIM');
// sem a janela de abertura, para o ORB (fecha no minuto 5) valer
const PLAN = tradingPlanSchema.parse({ avoidFirstMinutes: 0 });

/** ORB de alta nos 5 primeiros minutos, depois `rest`. */
function orbDay(rest: number[]) {
  return makeDay('WINSIM', [...ramp(26_000, 26_050, 300), ...rest]);
}
const session = (
  day: ReturnType<typeof orbDay>,
  trades: Parameters<typeof missedInSession>[0]['trades'] = [],
) => ({
  sessionId: 'ses_t',
  date: '2026-12-01',
  day,
  spec: WIN,
  upToStep: day.totalSteps - 1,
  trades,
});

describe('oportunidades não operadas', () => {
  it('setup do plano sem trade: conta, com o resultado até onde o pregão andou', () => {
    const up = orbDay([...ramp(26_050, 26_700, 900), ...new Array(300).fill(26_700)]);
    const [m, ...rest] = missedInSession(session(up), PLAN);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ setupId: 'orb', direction: 'long', time: '09:05' });
    expect(m!.outcome).toMatchObject({ result: 'alvo', r: 10 });

    const down = orbDay([...ramp(26_050, 25_900, 300), ...new Array(300).fill(25_900)]);
    const [s] = missedInSession(session(down), PLAN);
    expect(s!.outcome.result).toBe('stop');
    expect(s!.outcome.r!).toBeLessThan(0);

    // o saldo soma alvos e stops (não só os que deram certo)
    const sum = summarizeMissed([m!, s!]);
    expect(sum).toMatchObject({ count: 2, hits: 1, stops: 1, open: 0 });
    expect(sum.netR).toBeCloseTo(m!.outcome.r! + s!.outcome.r!, 2);
  });

  it('não conta: operado em até 5 min, com posição aberta, fora do plano ou em janela proibida', () => {
    const day = orbDay(new Array(900).fill(26_050));
    expect(missedInSession(session(day), PLAN)).toHaveLength(1);
    // entrou comprado 2 min depois do sinal
    expect(
      missedInSession(session(day, [{ direction: 'long', openStep: 420, closeStep: 600 }]), PLAN),
    ).toEqual([]);
    // entrar vendido não é "operar o sinal de compra"
    expect(
      missedInSession(session(day, [{ direction: 'short', openStep: 420, closeStep: 600 }]), PLAN),
    ).toHaveLength(1);
    // já estava posicionado quando o sinal apareceu
    expect(
      missedInSession(session(day, [{ direction: 'short', openStep: 100, closeStep: 400 }]), PLAN),
    ).toEqual([]);
    // setup fora do plano
    const noOrb = tradingPlanSchema.parse({ avoidFirstMinutes: 0, setups: ['pullback'] });
    expect(missedInSession(session(day), noOrb)).toEqual([]);
    // janela de abertura do plano (padrão: 5 min) cobre o ORB
    expect(missedInSession(session(day), tradingPlanSchema.parse({}))).toEqual([]);
  });

  it('não olha o futuro: só sinais até onde o pregão andou', () => {
    const day = generateDay('missed-a', WIN, VENUES.B3_WIN, 'trend_up');
    const full = missedInSession(session(day), PLAN);
    const half = missedInSession({ ...session(day), upToStep: 3 * 3600 }, PLAN);
    expect(half.length).toBeLessThanOrEqual(full.length);
    for (const m of half) expect(m.time <= '12:00').toBe(true);
  });
});
