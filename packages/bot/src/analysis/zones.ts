import type { StrategyParams } from '../config';
import { lte } from './candles';

export interface Zone {
  lo: number;
  hi: number;
  touches: number;
}

/**
 * Agrupa preços de pivôs em zonas: do mais baixo para o mais alto, um pivô entra no grupo se
 * estiver a até `zoneToleranceAtr` do anterior e o grupo não passar de `zoneMaxWidthAtr`.
 */
export function buildZones(prices: readonly number[], atr: number, p: StrategyParams): Zone[] {
  const sorted = [...prices].sort((a, b) => a - b);
  const out: Zone[] = [];
  let group: number[] = [];
  const flush = () => {
    if (group.length >= p.zoneMinTouches)
      out.push({ lo: group[0]!, hi: group.at(-1)!, touches: group.length });
    group = [];
  };
  for (const x of sorted) {
    const first = group[0];
    const last = group.at(-1);
    if (
      first !== undefined &&
      !(lte(x - last!, p.zoneToleranceAtr * atr) && lte(x - first, p.zoneMaxWidthAtr * atr))
    )
      flush();
    group.push(x);
  }
  flush();
  return out;
}

/** Resistência válida entre a entrada e o alvo (a zona que acabou de ser rompida não conta). */
export function obstacle(
  zones: readonly Zone[],
  entry: number,
  target: number,
  broken: Zone,
): Zone | null {
  return (
    zones.find((z) => z.hi > entry && z.lo < target && !(z.lo <= broken.hi && z.hi >= broken.lo)) ??
    null
  );
}
