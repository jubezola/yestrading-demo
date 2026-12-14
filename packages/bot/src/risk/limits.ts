import { zonedDate } from '@yestrading/shared';
import type { BotConfig } from '../config';

export interface LimitState {
  equity: number;
  peak: number;
  day: string;
  dayStartEquity: number;
  consecutiveStops: number;
  /** Motivo da paragem do dia, da paragem total ou da paragem manual. */
  dailyHalt: string | null;
  totalHalt: string | null;
  manualHalt: boolean;
}

/** Paragens diária e total. Contam só o resultado de operações fechadas. */
export class Limits {
  readonly state: LimitState;

  constructor(
    capital: number,
    private readonly risk: BotConfig['risk'],
    private readonly timeZone: string,
  ) {
    this.state = {
      equity: capital,
      peak: capital,
      day: '',
      dayStartEquity: capital,
      consecutiveStops: 0,
      dailyHalt: null,
      totalHalt: null,
      manualHalt: false,
    };
  }

  roll(t: number): void {
    const day = zonedDate(t, this.timeZone);
    const s = this.state;
    if (day === s.day) return;
    s.day = day;
    s.dayStartEquity = s.equity;
    s.consecutiveStops = 0;
    s.dailyHalt = null;
  }

  close(pnl: number, byStop: boolean): void {
    const s = this.state;
    s.equity += pnl;
    s.peak = Math.max(s.peak, s.equity);
    s.consecutiveStops = byStop ? s.consecutiveStops + 1 : 0;
    if (s.consecutiveStops >= this.risk.maxConsecutiveStops)
      s.dailyHalt = `${s.consecutiveStops} stops seguidos`;
    if (s.dayStartEquity - s.equity >= this.risk.maxDailyLossPct * s.dayStartEquity - 1e-9)
      s.dailyHalt = `perda de ${this.risk.maxDailyLossPct * 100}% no dia`;
    if (s.peak - s.equity >= this.risk.maxDrawdownPct * s.peak - 1e-9)
      s.totalHalt = `queda de ${this.risk.maxDrawdownPct * 100}% desde o máximo`;
  }

  /** Motivo para não abrir agora, ou null. `plannedLoss` é a perda se o stop for atingido. */
  blocked(plannedLoss = 0): string | null {
    const s = this.state;
    if (s.manualHalt) return 'paragem manual';
    if (s.totalHalt) return `paragem total: ${s.totalHalt}`;
    if (s.dailyHalt) return `paragem diária: ${s.dailyHalt}`;
    const lost = s.dayStartEquity - s.equity;
    if (lost + plannedLoss > this.risk.maxDailyLossPct * s.dayStartEquity + 1e-9)
      return 'o risco desta operação passaria o limite de perda do dia';
    return null;
  }

  /** Só o dono levanta a paragem total; o máximo de referência passa a ser o capital atual. */
  lift(): void {
    const s = this.state;
    s.manualHalt = false;
    s.totalHalt = null;
    s.peak = s.equity;
  }
}
