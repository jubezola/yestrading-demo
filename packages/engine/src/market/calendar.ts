import type { VenueId, VenueSpec } from '@yestrading/shared';
import { createRng } from '../rng';
import { flattenStep, venueTimeToStep } from './session-time';

export type EventImpact = 'high' | 'medium';

export interface CalendarEvent {
  /** Passo (segundos desde a abertura). */
  step: number;
  /** Hora do pregão HH:MM. */
  time: string;
  name: string;
  impact: EventImpact;
}

interface Template {
  time: string;
  name: string;
  impact: EventImpact;
}

/** Eventos fictícios em horários fixos, no fuso de cada pregão. Nomes sempre marcados como fictícios. */
const TEMPLATES: Record<VenueId, Template[]> = {
  B3_STOCKS: [
    { time: '10:30', name: 'Payroll EUA (fictício)', impact: 'high' },
    { time: '12:00', name: 'Leilão do Tesouro (fictício)', impact: 'medium' },
    { time: '15:00', name: 'Discurso do BC (fictício)', impact: 'medium' },
    { time: '16:00', name: 'Ata do Copom (fictício)', impact: 'high' },
  ],
  B3_WIN: [
    { time: '09:00', name: 'IPCA (fictício)', impact: 'high' },
    { time: '10:30', name: 'Payroll EUA (fictício)', impact: 'high' },
    { time: '12:00', name: 'Leilão do Tesouro (fictício)', impact: 'medium' },
    { time: '15:00', name: 'Discurso do BC (fictício)', impact: 'medium' },
    { time: '16:00', name: 'Ata do Copom (fictício)', impact: 'high' },
  ],
  B3_WDO: [
    { time: '09:00', name: 'IPCA (fictício)', impact: 'high' },
    { time: '10:30', name: 'Payroll EUA (fictício)', impact: 'high' },
    { time: '12:00', name: 'Leilão de swap cambial (fictício)', impact: 'medium' },
    { time: '16:00', name: 'Ata do Copom (fictício)', impact: 'high' },
  ],
  CME_EQUITY: [
    { time: '10:00', name: 'ISM (fictício)', impact: 'medium' },
    { time: '10:30', name: 'Estoques de petróleo (fictício)', impact: 'medium' },
    { time: '14:00', name: 'Decisão do FOMC (fictício)', impact: 'high' },
  ],
  US_EQUITY: [
    { time: '10:00', name: 'ISM (fictício)', impact: 'medium' },
    { time: '10:30', name: 'Estoques de petróleo (fictício)', impact: 'medium' },
    { time: '14:00', name: 'Decisão do FOMC (fictício)', impact: 'high' },
  ],
  EURONEXT_LIS: [
    { time: '09:00', name: 'PMI zona do euro (fictício)', impact: 'medium' },
    { time: '13:15', name: 'Decisão do BCE (fictício)', impact: 'high' },
    { time: '13:30', name: 'Payroll EUA (fictício)', impact: 'high' },
  ],
  CFD_EU: [
    { time: '09:00', name: 'PMI zona do euro (fictício)', impact: 'medium' },
    { time: '13:15', name: 'Decisão do BCE (fictício)', impact: 'high' },
    { time: '13:30', name: 'Payroll EUA (fictício)', impact: 'high' },
    { time: '19:00', name: 'Decisão do FOMC (fictício)', impact: 'high' },
  ],
  CFD_CRYPTO: [
    { time: '13:30', name: 'Payroll EUA (fictício)', impact: 'high' },
    { time: '19:00', name: 'Decisão do FOMC (fictício)', impact: 'high' },
  ],
};

/**
 * Calendário do dia: determinístico pela seed e igual para todos os instrumentos do mesmo pregão.
 * Cada evento do modelo entra com probabilidade fixa; eventos na janela de zeragem ficam de fora.
 */
export function generateCalendar(seed: string, venue: VenueSpec): CalendarEvent[] {
  const rng = createRng(`${seed}|calendar|${venue.id}`);
  const limit = flattenStep(venue);
  const out: CalendarEvent[] = [];
  for (const t of TEMPLATES[venue.id]) {
    const include = rng.next() < (t.impact === 'high' ? 0.55 : 0.4);
    const step = venueTimeToStep(venue, t.time);
    if (!include || step === null || step >= limit) continue;
    out.push({ step, time: t.time, name: t.name, impact: t.impact });
  }
  return out;
}
