import type { VenueSpec } from './venues';

export interface ZonedParts {
  /** 0 = domingo … 6 = sábado */
  weekday: number;
  hour: number;
  minute: number;
  /** HH:MM:SS */
  hms: string;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Hora de parede num fuso IANA (respeita horário de verão). */
export function zonedParts(epochMs: number, timeZone: string): ZonedParts {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  const second = get('second');
  return {
    weekday: WEEKDAYS[get('weekday')] ?? 0,
    hour,
    minute,
    hms: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${second.padStart(2, '0')}`,
  };
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** Data local (YYYY-MM-DD) num fuso. */
export function zonedDate(epochMs: number, timeZone: string): string {
  let f = dateFormatters.get(timeZone);
  if (!f) {
    // criar o formatador é caro (o backtest chama isto uma vez por vela)
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, f);
  }
  return f.format(new Date(epochMs));
}

/** Epoch (ms) de uma data + hora de parede num fuso IANA (respeita horário de verão). */
export function zonedTimeToEpoch(date: string, hhmm: string, timeZone: string): number {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y ?? 1970, (mo ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
    const asWall = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
    guess += wall - asWall;
  }
  return guess;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export type VenuePhase = 'open' | 'closed' | 'weekend';

export interface VenueStatus {
  phase: VenuePhase;
  localTime: string;
  /** Minutos até abrir (se fechado em dia útil, antes da abertura) ou até fechar (se aberto). */
  minutesToChange: number | null;
}

/**
 * Status do pregão no instante dado. Não considera feriados (calendário de feriados é da Fase 5).
 * Pregões de 24h (cripto) ficam abertos também no fim de semana.
 */
export function venueStatus(venue: VenueSpec, epochMs: number): VenueStatus {
  const z = zonedParts(epochMs, venue.timeZone);
  const now = z.hour * 60 + z.minute;
  const open = toMinutes(venue.open);
  const close = toMinutes(venue.close);
  const allWeek = open === 0 && close >= 23 * 60 + 59;
  if (!allWeek && (z.weekday === 0 || z.weekday === 6)) {
    return { phase: 'weekend', localTime: z.hms, minutesToChange: null };
  }
  if (now >= open && now < close) {
    return { phase: 'open', localTime: z.hms, minutesToChange: allWeek ? null : close - now };
  }
  return {
    phase: 'closed',
    localTime: z.hms,
    minutesToChange: now < open ? open - now : null,
  };
}
