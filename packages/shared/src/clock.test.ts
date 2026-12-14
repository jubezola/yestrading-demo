import { describe, expect, it } from 'vitest';
import { VENUES } from './venues';
import { venueStatus, zonedParts } from './clock';

// 2026-11-30 é segunda-feira. Brasília = UTC−3 (sem horário de verão); Lisboa = UTC+0 no inverno.
const utc = (iso: string) => Date.parse(iso);

describe('relógio dos pregões', () => {
  it('converte para a hora da bolsa', () => {
    expect(zonedParts(utc('2026-11-30T12:00:00Z'), 'America/Sao_Paulo').hms).toBe('09:00:00');
    expect(zonedParts(utc('2026-11-30T12:00:00Z'), 'Europe/Lisbon').hms).toBe('12:00:00');
    expect(zonedParts(utc('2026-07-01T12:00:00Z'), 'Europe/Lisbon').hms).toBe('13:00:00');
  });

  it('WIN abre às 09:00 de Brasília', () => {
    expect(venueStatus(VENUES.B3_WIN, utc('2026-11-30T11:59:00Z')).phase).toBe('closed');
    expect(venueStatus(VENUES.B3_WIN, utc('2026-11-30T11:59:00Z')).minutesToChange).toBe(1);
    expect(venueStatus(VENUES.B3_WIN, utc('2026-11-30T12:00:00Z')).phase).toBe('open');
  });

  it('ações B3 fecham às 17:55', () => {
    const s = venueStatus(VENUES.B3_STOCKS, utc('2026-11-30T20:50:00Z')); // 17:50 BRT
    expect(s).toMatchObject({ phase: 'open', minutesToChange: 5 });
    expect(venueStatus(VENUES.B3_STOCKS, utc('2026-11-30T20:55:00Z')).phase).toBe('closed');
  });

  it('fim de semana fechado, exceto cripto', () => {
    const sat = utc('2026-11-28T14:00:00Z');
    expect(venueStatus(VENUES.EURONEXT_LIS, sat).phase).toBe('weekend');
    expect(venueStatus(VENUES.CFD_CRYPTO, sat).phase).toBe('open');
  });

  it('NY usa o horário de Nova York', () => {
    expect(venueStatus(VENUES.US_EQUITY, utc('2026-11-30T14:30:00Z')).phase).toBe('open'); // 09:30 EST
    expect(venueStatus(VENUES.US_EQUITY, utc('2026-11-30T14:29:00Z')).phase).toBe('closed');
  });
});

describe('data e hora por fuso', () => {
  it('converte hora de parede para epoch (inverno e verão)', async () => {
    const { zonedTimeToEpoch, zonedDate } = await import('./clock');
    expect(zonedTimeToEpoch('2026-11-30', '09:00', 'America/Sao_Paulo')).toBe(
      Date.parse('2026-11-30T12:00:00Z'),
    );
    expect(zonedTimeToEpoch('2026-11-30', '08:00', 'Europe/Lisbon')).toBe(
      Date.parse('2026-11-30T08:00:00Z'),
    );
    expect(zonedTimeToEpoch('2026-07-01', '08:00', 'Europe/Lisbon')).toBe(
      Date.parse('2026-07-01T07:00:00Z'),
    );
    expect(zonedTimeToEpoch('2026-07-01', '09:30', 'America/New_York')).toBe(
      Date.parse('2026-07-01T13:30:00Z'),
    );
    expect(zonedDate(Date.parse('2026-11-30T02:00:00Z'), 'America/Sao_Paulo')).toBe('2026-11-29');
  });
  it('configurações e plano padrão válidos', async () => {
    const { DEFAULT_SETTINGS } = await import('./settings');
    const { DEFAULT_PLAN, tradingPlanSchema } = await import('./plan');
    expect(DEFAULT_SETTINGS.confirmOrders).toBe(false);
    expect(DEFAULT_PLAN.riskPerTradePct).toBe(0.01);
    expect(DEFAULT_PLAN.setups).toHaveLength(6);
    expect(tradingPlanSchema.safeParse({ ...DEFAULT_PLAN, riskPerTradePct: 0.5 }).success).toBe(
      false,
    );
    expect(
      tradingPlanSchema.safeParse({
        ...DEFAULT_PLAN,
        avoidWindows: [{ start: '12:00', end: '25:00' }],
      }).success,
    ).toBe(false);
  });
});
