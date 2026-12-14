import type { StrategyParams } from '../config';
import { body, isBullEngulfing, isHammer, isStrongBull, lte, type Candle } from './candles';
import { pivotAt, Structure, type Pivot, type Trend } from './structure';
import { buildZones, type Zone } from './zones';

export type SetupState = 'A_PROCURAR' | 'ROMPIDA' | 'PULLBACK';

export interface Setup {
  state: Exclude<SetupState, 'A_PROCURAR'>;
  zone: Zone;
  breakIndex: number;
  breakBody: number;
  lastTouch: number;
  pullbackLow: number;
}

export interface Signal {
  /** Vela do gatilho; a entrada é na abertura da seguinte. */
  index: number;
  t: number;
  zone: Zone;
  stop: number;
  close: number;
  atr: number;
  pattern: 'martelo' | 'engolfo';
}

export interface Step {
  atr: number | null;
  trend: Trend;
  choch: boolean;
  state: SetupState;
  signal: Signal | null;
  /** O que mudou nesta vela (rompimento, anulação...). */
  notes: string[];
}

/**
 * Análise incremental para a COMPRA: recebe uma vela fechada de cada vez e nunca olha para a
 * frente. A venda usa outra instância alimentada com `mirror(c)`.
 */
export class Analyzer {
  readonly candles: Candle[] = [];
  readonly tops: Pivot[] = [];
  readonly bottoms: Pivot[] = [];
  atr: number | null = null;
  setup: Setup | null = null;
  private trSum = 0;
  private readonly structure = new Structure();
  private prevAtr: number | null = null;

  constructor(private readonly p: StrategyParams) {}

  get trend(): Trend {
    return this.structure.trend;
  }

  /** Descarta o setup em andamento (buraco nos dados). */
  reset(): void {
    this.setup = null;
  }

  /** Zonas com os pivôs confirmados até o fecho da vela `upTo`. */
  zones(upTo = this.candles.length - 1, atr = this.atr): Zone[] {
    if (atr === null) return [];
    const from = upTo - this.p.zoneLookback;
    const prices: number[] = [];
    for (const list of [this.tops, this.bottoms])
      for (let k = list.length - 1; k >= 0; k--) {
        const x = list[k]!;
        if (x.i <= from) break;
        if (x.at <= upTo) prices.push(x.price);
      }
    return buildZones(prices, atr, this.p);
  }

  step(c: Candle): Step {
    const prev = this.candles.at(-1);
    this.candles.push(c);
    const i = this.candles.length - 1;
    this.updateAtr(c, prev);

    const known = { lastTop: this.tops.at(-1), lastBottom: this.bottoms.at(-1) };
    const j = i - this.p.pivotWing;
    const pv = pivotAt(this.candles, j, this.p.pivotWing);
    if (pv.top) this.tops.push({ i: j, at: i, price: this.candles[j]!.h });
    if (pv.bottom) this.bottoms.push({ i: j, at: i, price: this.candles[j]!.l });

    const atr = this.atr;
    const { choch } = this.structure.update(
      i,
      c.c,
      known,
      this.tops,
      this.bottoms,
      this.p.structureMinDiffAtr * (atr ?? 0),
    );

    const notes: string[] = [];
    let signal: Signal | null = null;
    if (atr !== null && prev) {
      if (this.setup) signal = this.follow(c, prev, i, atr, choch, notes);
      else this.search(c, prev, i, atr, notes);
    }
    return {
      atr,
      trend: this.structure.trend,
      choch,
      state: this.setup?.state ?? 'A_PROCURAR',
      signal,
      notes,
    };
  }

  private updateAtr(c: Candle, prev: Candle | undefined) {
    const tr = prev
      ? Math.max(c.h - c.l, Math.abs(c.h - prev.c), Math.abs(c.l - prev.c))
      : c.h - c.l;
    const n = this.p.atrPeriod;
    this.prevAtr = this.atr;
    if (this.candles.length <= n) {
      this.trSum += tr;
      if (this.candles.length === n) this.atr = this.trSum / n;
    } else this.atr = (this.atr! * (n - 1) + tr) / n;
  }

  /** A_PROCURAR → ROMPIDA: estrutura de alta e vela de força que fecha acima de uma resistência. */
  private search(c: Candle, prev: Candle, i: number, atr: number, notes: string[]) {
    if (this.structure.trend !== 'ALTA' || !isStrongBull(c, atr, this.p)) return;
    const broken = this.zones(i - 1, this.prevAtr)
      .filter((z) => prev.c <= z.hi && c.c > z.hi + this.p.zoneBreakAtr * atr)
      .at(-1);
    if (!broken) return;
    this.setup = {
      state: 'ROMPIDA',
      zone: broken,
      breakIndex: i,
      breakBody: body(c),
      lastTouch: i,
      pullbackLow: Infinity,
    };
    notes.push('rompimento da resistência com vela de força');
  }

  private cancel(notes: string[], reason: string): null {
    this.setup = null;
    notes.push(`anulado: ${reason}`);
    return null;
  }

  /** ROMPIDA → PULLBACK → gatilho, ou anulação. */
  private follow(
    c: Candle,
    prev: Candle,
    i: number,
    atr: number,
    choch: boolean,
    notes: string[],
  ): Signal | null {
    const s = this.setup!;
    if (choch) return this.cancel(notes, 'CHOCH');
    if (c.c < s.zone.lo) return this.cancel(notes, 'fecho abaixo da zona');
    s.pullbackLow = Math.min(s.pullbackLow, c.l);
    const k = i - s.breakIndex;
    const touch = lte(c.l, s.zone.hi);

    if (s.state === 'ROMPIDA') {
      if (touch && k >= this.p.pullbackMin) {
        const back = this.candles.slice(s.breakIndex + 1, i + 1);
        const avg = back.reduce((sum, x) => sum + body(x), 0) / back.length;
        if (!lte(avg, this.p.pullbackBodyRatio * s.breakBody))
          return this.cancel(notes, 'regresso com velas grandes');
        s.state = 'PULLBACK';
        s.lastTouch = i;
        notes.push('pullback na zona');
      } else if (k >= this.p.pullbackMax) {
        return this.cancel(notes, `sem toque em ${this.p.pullbackMax} velas`);
      } else return null;
    } else if (touch) s.lastTouch = i;
    else if (i - s.lastTouch >= this.p.pullbackMax)
      return this.cancel(notes, `${this.p.pullbackMax} velas sem toque`);

    if (!touch) return null;
    const pattern = isHammer(c, this.p) ? 'martelo' : isBullEngulfing(prev, c) ? 'engolfo' : null;
    if (!pattern) return null;
    this.setup = null;
    notes.push(`gatilho: ${pattern}`);
    return {
      index: i,
      t: c.t,
      zone: s.zone,
      stop: s.pullbackLow - this.p.stopBufferAtr * atr,
      close: c.c,
      atr,
      pattern,
    };
  }
}
