import { describe, expect, it } from 'vitest';
import { brDayTradeByMonth, ptYear, type TaxTrade } from './tax';

const t = (date: string, netMinor: number): TaxTrade => ({
  date,
  closeAt: Date.parse(`${date}T15:00:00Z`),
  netMinor,
});

describe('Brasil: day trade 20%, IRRF 1%, DARF 6015, prejuízo só compensa day trade', () => {
  const months = brDayTradeByMonth([
    t('2026-01-05', 1_000_00),
    t('2026-01-06', -300_00),
    t('2026-02-10', -500_00),
    t('2026-03-02', 2_000_00),
    t('2026-04-01', 40_00),
    t('2026-05-04', 100_00),
  ]);
  const by = Object.fromEntries(months.map((m) => [m.month, m]));

  it('janeiro: 20% de R$700 menos IRRF de 1% do dia positivo', () => {
    expect(by['2026-01']).toMatchObject({
      resultMinor: 700_00,
      irrfMinor: 10_00,
      grossTaxMinor: 140_00,
      taxDueMinor: 130_00,
      darfMinor: 130_00,
      darfCode: '6015',
    });
  });

  it('fevereiro: prejuízo vira saldo a compensar', () => {
    expect(by['2026-02']).toMatchObject({ taxDueMinor: 0, carriedLossOutMinor: 500_00 });
  });

  it('março: compensa o prejuízo de fevereiro', () => {
    expect(by['2026-03']).toMatchObject({
      carriedLossInMinor: 500_00,
      taxableMinor: 1_500_00,
      grossTaxMinor: 300_00,
      irrfMinor: 20_00,
      taxDueMinor: 280_00,
      carriedLossOutMinor: 0,
    });
  });

  it('DARF abaixo de R$10 acumula para o mês seguinte', () => {
    expect(by['2026-04']).toMatchObject({ taxDueMinor: 7_60, darfMinor: 0, darfCarryMinor: 7_60 });
    expect(by['2026-05']).toMatchObject({
      taxDueMinor: 19_00,
      darfMinor: 26_60,
      darfCarryMinor: 0,
    });
  });
});

describe('Portugal: 28% ou englobamento', () => {
  const trades = [t('2026-03-01', 6_000_00), t('2026-06-01', 4_000_00), t('2025-12-01', 99_000_00)];

  it('taxa autónoma de 28% abaixo do último escalão', () => {
    expect(ptYear(trades, '2026', 50_000_00)).toMatchObject({
      balanceMinor: 10_000_00,
      regime: 'taxa_autonoma',
      taxDueMinor: 2_800_00,
    });
  });

  it('englobamento obrigatório quando o rendimento atinge €86.634', () => {
    expect(ptYear(trades, '2026', 80_000_00)).toMatchObject({
      mandatoryEnglobamento: true,
      regime: 'englobamento_obrigatorio',
      taxDueMinor: 4_800_00,
    });
  });

  it('saldo negativo: sem imposto', () => {
    expect(ptYear([t('2026-01-01', -1_00)], '2026', 0)).toMatchObject({
      regime: 'sem_imposto',
      taxDueMinor: 0,
    });
  });
});
