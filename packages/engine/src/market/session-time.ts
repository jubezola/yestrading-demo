import type { VenueSpec } from '@yestrading/shared';

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Duração do pregão em minutos. */
export function sessionMinutes(venue: VenueSpec): number {
  return hhmmToMinutes(venue.close) - hhmmToMinutes(venue.open);
}

/** Cada passo do motor é 1 segundo de pregão. */
export const STEP_SECONDS = 1;

export function totalSteps(venue: VenueSpec): number {
  return sessionMinutes(venue) * 60;
}

/** Passo a partir do qual a corretora zera posições e não aceita novas aberturas. */
export function flattenStep(venue: VenueSpec): number {
  const t = totalSteps(venue);
  return Math.max(0, t - venue.forcedFlattenMinutesBeforeClose * 60);
}

/** Converte um horário HH:MM do pregão em passo (segundos desde a abertura), ou null se fora. */
export function venueTimeToStep(venue: VenueSpec, hhmm: string): number | null {
  const s = (hhmmToMinutes(hhmm) - hhmmToMinutes(venue.open)) * 60;
  return s >= 0 && s < totalSteps(venue) ? s : null;
}

/** Hora do pregão (HH:MM:SS) para um passo. */
export function stepToVenueTime(venue: VenueSpec, step: number): string {
  const total = hhmmToMinutes(venue.open) * 60 + step;
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
}
