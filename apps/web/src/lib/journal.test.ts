import { describe, expect, it } from 'vitest';
import type { JournalRecord } from '@yestrading/shared';
import { journalCsv } from './journal';

const rec: JournalRecord = {
  id: 'ses_a:T1',
  sessionId: 'ses_a',
  tradeId: 'T1',
  accountId: 'acc_1',
  accountCurrency: 'EUR',
  symbol: 'LISSIM',
  instrumentCurrency: 'EUR',
  venueId: 'EURONEXT_LIS',
  seed: '2026-11-29',
  direction: 'long',
  openAt: Date.parse('2026-11-30T10:00:00Z'),
  closeAt: Date.parse('2026-11-30T10:06:00Z'),
  durationSec: 360,
  exchangeHour: 10,
  exchangeWeekday: 1,
  entryQty: 197,
  avgEntry: 50.31,
  avgExit: 50.21,
  initialStop: 50.21,
  initialTarget: 50.51,
  stopAddedLate: false,
  grossAccountMinor: -1970,
  costsAccountMinor: 499,
  netAccountMinor: -2469,
  riskAccountMinor: 1970,
  r: -1.2533,
  grossR: -1,
  maeR: -0.9,
  mfeR: 0.9,
  maePoints: -0.09,
  mfePoints: 0.09,
  closeReason: 'stop',
  setupId: 'pullback',
  reason: 'Recuo na EMA 20; "limpo"',
  confidence: 4,
  emotion: 'calm',
  violations: [],
  adherent: true,
  lesson: 'Stop curto; custos pesaram',
  screenshots: { entry: true, exit: true },
};

describe('exportação CSV do diário', () => {
  it('BOM, separador ";", decimais com vírgula e aspas escapadas', () => {
    const csv = journalCsv([rec]);
    expect(csv.startsWith('﻿')).toBe(true);
    const [header, line] = csv.slice(1).split('\r\n');
    expect(header!.split(';')).toHaveLength(28);
    expect(line).toContain(';LISSIM;Compra;Pullback / bandeira;');
    expect(line).toContain('"Recuo na EMA 20; ""limpo"""');
    expect(line).toContain(';-24,69;'); // líquido em euros
    expect(line).toContain(';Sim;');
  });
});
