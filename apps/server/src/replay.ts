import { dayFromBars, type CsvBar, type ReplayBuild } from '@yestrading/engine';
import { VENUES, getInstrument } from '@yestrading/shared';
import type { Store } from './store';

export interface ReplayInfo {
  build: ReplayBuild;
  name: string;
  symbol: string;
  intervalSec: number;
  /** Barras do dataset inteiro (o histórico dos pregões anteriores sai daqui). */
  bars: CsvBar[];
}

/** Poucos dias em memória: cada um ocupa algumas centenas de KB. */
const cache = new Map<string, ReplayInfo>();
const MAX_CACHE = 6;

/**
 * Monta (ou reaproveita) o pregão de um dia de um dataset importado. Devolve null se o dataset
 * não existe mais (sessões antigas continuam no diário, sem o contexto de mercado do coach).
 */
export async function replayDayFor(
  store: Store,
  userId: string,
  replay: { datasetId: string; date: string },
  seed: string,
): Promise<ReplayInfo | null> {
  const key = `${userId}|${replay.datasetId}|${replay.date}|${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const d = await store.getDataset(userId, replay.datasetId);
  if (!d) return null;
  const spec = getInstrument(d.symbol);
  const bars = JSON.parse(d.barsJson) as CsvBar[];
  const build = dayFromBars(bars, replay.date, spec, VENUES[spec.venue], seed);
  const info = { build, name: d.name, symbol: d.symbol, intervalSec: d.intervalSec ?? 60, bars };
  cache.set(key, info);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  return info;
}

export function forgetDataset(datasetId: string): void {
  for (const k of [...cache.keys()]) if (k.includes(`|${datasetId}|`)) cache.delete(k);
}
