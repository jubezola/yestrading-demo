import { describe, expect, it } from 'vitest';
import { INSTRUMENTS } from '@yestrading/shared';
import { rankMarkets, regionFromLocale, type FocusInput } from './focus';

const NOW = Date.UTC(2026, 11, 7, 12);
const ACCOUNTS: FocusInput['accounts'] = [
  { currency: 'BRL', balanceMinor: 20_000_00 },
  { currency: 'EUR', balanceMinor: 10_000_00 },
  { currency: 'USD', balanceMinor: 10_000_00 },
];
const input = (over: Partial<FocusInput> = {}): FocusInput => ({
  region: 'BR',
  accounts: ACCOUNTS,
  riskPerTradePct: 0.01,
  planMarkets: ['WINSIM'],
  nowMs: NOW,
  ...over,
});
const focus = (i: FocusInput) => rankMarkets(i).filter((f) => f.verdict === 'foco');

describe('mercado de foco', () => {
  it('sempre exatamente um foco, e todos os instrumentos avaliados', () => {
    for (const region of ['BR', 'PT'] as const) {
      const r = rankMarkets(input({ region }));
      expect(r).toHaveLength(INSTRUMENTS.length);
      expect(focus(input({ region }))).toHaveLength(1);
      expect(r[0]!.verdict).toBe('foco');
      expect(r.filter((f) => f.verdict === 'alternativa').length).toBeLessThanOrEqual(2);
    }
  });

  it('Brasil, conta padrão: mini-índice, com motivos em números', () => {
    const [f] = focus(input());
    expect(f).toMatchObject({
      symbol: 'WINSIM',
      units: 4,
      accountCurrency: 'BRL',
      localHours: '09:00–18:25',
    });
    expect(f!.costOfStop).toBeLessThan(0.05);
    expect(f!.pros.join(' ')).toContain('cabem 4 contratos');
  });

  it('Portugal: a B3 fica fora de alcance e o foco vai para um micro futuro da CME', () => {
    const r = rankMarkets(input({ region: 'PT' }));
    const win = r.find((f) => f.symbol === 'WINSIM')!;
    expect(win.verdict).toBe('evitar');
    expect(win.blocker).toContain('corretora brasileira');
    expect(['MESSIM', 'MNQSIM']).toContain(r[0]!.symbol);
    expect(r[0]!.localHours).toBe('14:30–21:00');
  });

  it('CFD e cripto nunca são alternativa recomendada', () => {
    for (const region of ['BR', 'PT'] as const)
      for (const f of rankMarkets(input({ region })))
        if (f.symbol.endsWith('CFD')) expect(f.verdict).toBe('evitar');
  });

  it('conta pequena: o mercado em que nem 1 contrato cabe sai da lista', () => {
    const tiny = input({ accounts: [{ currency: 'BRL', balanceMinor: 2_000_00 }] });
    const win = rankMarkets(tiny).find((f) => f.symbol === 'WINSIM')!;
    // R$ 20 de risco não cobre o stop típico de R$ 48
    expect(win.verdict).toBe('evitar');
    expect(win.blocker).toContain('nem 1 contrato');
  });

  it('custo que come o stop bloqueia (ação com corretagem por ordem)', () => {
    const lis = rankMarkets(input({ region: 'PT' })).find((f) => f.symbol === 'LISSIM')!;
    expect(lis.costOfStop).toBeGreaterThan(0.2);
    expect(lis.blocker).toContain('Custos');
  });

  it('prática acumulada pesa a favor de continuar no mesmo mercado', () => {
    const base = rankMarkets(input()).find((f) => f.symbol === 'WDOSIM')!;
    const practiced = rankMarkets(input({ practice: { WDOSIM: 40 } })).find(
      (f) => f.symbol === 'WDOSIM',
    )!;
    expect(practiced.score).toBeGreaterThan(base.score);
    expect(practiced.pros.join(' ')).toContain('40 trades');
  });

  it('região padrão pelo idioma', () => {
    expect(regionFromLocale('pt-PT')).toBe('PT');
    expect(regionFromLocale('pt-BR')).toBe('BR');
  });
});
