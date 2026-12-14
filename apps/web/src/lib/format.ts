import { DEFAULT_LOCAL_TIME_ZONE, VENUES, type Currency, type VenueId } from '@yestrading/shared';
import { getLocale } from './i18n';

const moneyFmt = new Map<string, Intl.NumberFormat>();

/** Valor em unidades mínimas → moeda formatada. */
export function money(minor: number, currency: Currency, signed = false): string {
  const key = `${currency}|${signed}`;
  let f = moneyFmt.get(key);
  if (!f) {
    f = new Intl.NumberFormat(getLocale(), {
      style: 'currency',
      currency,
      ...(signed ? { signDisplay: 'exceptZero' } : {}),
    });
    moneyFmt.set(key, f);
  }
  return f.format(minor / 100);
}

export function price(p: number, decimals: number): string {
  return p.toLocaleString(getLocale(), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function num(n: number, max = 2): string {
  return n.toLocaleString(getLocale(), { maximumFractionDigits: max });
}

export function rMultiple(r: number | null): string {
  if (r === null || !Number.isFinite(r)) return '—';
  return `${r > 0 ? '+' : ''}${r.toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}R`;
}

export function pct(x: number, digits = 1): string {
  return `${(x * 100).toLocaleString(getLocale(), { maximumFractionDigits: digits })}%`;
}

const timeFmt = new Map<string, Intl.DateTimeFormat>();
export function clockIn(epochMs: number, timeZone: string, seconds = true): string {
  const key = `${timeZone}|${seconds}`;
  let f = timeFmt.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      ...(seconds ? { second: '2-digit' } : {}),
      hourCycle: 'h23',
    });
    timeFmt.set(key, f);
  }
  return f.format(new Date(epochMs));
}

export function venueTz(id: string): string {
  return VENUES[id as VenueId]?.timeZone ?? DEFAULT_LOCAL_TIME_ZONE;
}

/** Hora da bolsa e de Lisboa para um passo da sessão. */
export function stepTimes(
  openEpochMs: number,
  step: number,
  venueId: string,
): { exchange: string; local: string; epoch: number } {
  const epoch = openEpochMs + step * 1000;
  return {
    exchange: clockIn(epoch, venueTz(venueId)),
    local: clockIn(epoch, DEFAULT_LOCAL_TIME_ZONE),
    epoch,
  };
}

export function toneClass(x: number): string {
  return x > 0 ? 'text-up' : x < 0 ? 'text-down' : 'text-muted';
}
