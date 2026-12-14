import type { VenueId } from './instruments';

/**
 * Horários de pregão reais e configuráveis. A B3 revê os horários duas vezes por ano;
 * os valores abaixo valem desde 3/11/2026 (horário de Brasília).
 */
export interface VenueSpec {
  id: VenueId;
  name: string;
  timeZone: string;
  /** HH:MM no fuso da bolsa. */
  open: string;
  close: string;
  /** Fim do call de fechamento, quando existe. */
  closingCallEnd?: string;
  /** Minutos antes do fechamento em que a corretora zera posições de day trade. */
  forcedFlattenMinutesBeforeClose: number;
}

export const VENUES: Record<VenueId, VenueSpec> = {
  B3_STOCKS: {
    id: 'B3_STOCKS',
    name: 'B3 — ações',
    timeZone: 'America/Sao_Paulo',
    open: '10:00',
    close: '17:55',
    closingCallEnd: '18:00',
    forcedFlattenMinutesBeforeClose: 15,
  },
  B3_WIN: {
    id: 'B3_WIN',
    name: 'B3 — mini-índice',
    timeZone: 'America/Sao_Paulo',
    open: '09:00',
    close: '18:25',
    forcedFlattenMinutesBeforeClose: 15,
  },
  B3_WDO: {
    id: 'B3_WDO',
    name: 'B3 — mini-dólar',
    timeZone: 'America/Sao_Paulo',
    open: '09:00',
    close: '18:30',
    forcedFlattenMinutesBeforeClose: 15,
  },
  CME_EQUITY: {
    id: 'CME_EQUITY',
    name: 'CME — micro futuros (sessão regular)',
    timeZone: 'America/New_York',
    open: '09:30',
    close: '16:00',
    forcedFlattenMinutesBeforeClose: 10,
  },
  EURONEXT_LIS: {
    id: 'EURONEXT_LIS',
    name: 'Euronext Lisboa',
    timeZone: 'Europe/Lisbon',
    open: '08:00',
    close: '16:30',
    forcedFlattenMinutesBeforeClose: 10,
  },
  US_EQUITY: {
    id: 'US_EQUITY',
    name: 'EUA — ações',
    timeZone: 'America/New_York',
    open: '09:30',
    close: '16:00',
    forcedFlattenMinutesBeforeClose: 10,
  },
  CFD_EU: {
    id: 'CFD_EU',
    name: 'CFD (UE)',
    timeZone: 'Europe/Lisbon',
    open: '08:00',
    close: '22:00',
    forcedFlattenMinutesBeforeClose: 0,
  },
  CFD_CRYPTO: {
    id: 'CFD_CRYPTO',
    name: 'CFD cripto',
    timeZone: 'Europe/Lisbon',
    open: '00:00',
    close: '23:59',
    forcedFlattenMinutesBeforeClose: 0,
  },
};

/** Fuso local de exibição do usuário (a hora da bolsa é sempre mostrada junto). */
export const DEFAULT_LOCAL_TIME_ZONE = 'Europe/Lisbon';
