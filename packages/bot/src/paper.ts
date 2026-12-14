import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configSchema, INTERVAL_MS, type BotConfig } from './config';
import type { Candle } from './analysis/candles';
import { Trader, type JournalEntry } from './exec/trader';
import { fetchCandles } from './market/binance';
import { parseCandles, toCsv } from './market/csv';

/**
 * Simulação ao vivo. Como o servidor do YeStrading, persiste por repetição: guarda as velas e os
 * comandos e reconstrói tudo a cada arranque, por isso um reinício não duplica operações nem
 * apaga limites.
 */
export interface PaperState {
  config: BotConfig;
  startedAt: number;
  /** Antes deste instante as velas só aquecem a análise. */
  tradeFrom: number;
  commands: { t: number; type: 'parar' | 'levantar' }[];
  /** Velas que chegaram tarde: não se decide com elas. */
  late: number[];
  /** Linhas do diário já mostradas. */
  reported: number;
}

const WARMUP_CANDLES = 1500;

/** Grava num ficheiro temporário e troca, para uma falha a meio não corromper o estado. */
function writeSafe(path: string, text: string) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

const stateFile = (dir: string) => join(dir, 'estado.json');
const candlesFile = (dir: string) => join(dir, 'velas.csv');

export function loadState(dir: string): PaperState | null {
  if (!existsSync(stateFile(dir))) return null;
  const s = JSON.parse(readFileSync(stateFile(dir), 'utf8')) as PaperState;
  return { ...s, config: configSchema.parse(s.config) };
}

export const saveState = (dir: string, s: PaperState) =>
  writeSafe(stateFile(dir), JSON.stringify(s, null, 2));

export function loadCandles(dir: string, config: BotConfig): Candle[] {
  if (!existsSync(candlesFile(dir))) return [];
  return parseCandles(readFileSync(candlesFile(dir), 'utf8'), INTERVAL_MS[config.market.interval])
    .candles;
}

export function replay(state: PaperState, candles: readonly Candle[]): Trader {
  const trader = new Trader(state.config, state.tradeFrom);
  const late = new Set(state.late);
  const commands = [...state.commands].sort((a, b) => a.t - b.t);
  let k = 0;
  const apply = (until: number) => {
    for (; k < commands.length && commands[k]!.t <= until; k++) {
      if (commands[k]!.type === 'levantar') trader.limits.lift();
      else {
        trader.limits.state.manualHalt = true;
        trader.pending = null;
      }
    }
  };
  for (const c of candles) {
    apply(c.t);
    trader.onCandle(late.has(c.t) ? { ...c, late: true } : c);
  }
  apply(Infinity);
  return trader;
}

export function addCommand(dir: string, type: 'parar' | 'levantar', now: number): boolean {
  const state = loadState(dir);
  if (!state) return false;
  state.commands.push({ t: now, type });
  saveState(dir, state);
  return true;
}

export function journalCsv(entries: readonly JournalEntry[]): string {
  const cols = [
    'time',
    'direction',
    'kind',
    'reason',
    'entry',
    'stop',
    'target',
    'qty',
    'pnl',
    'r',
  ] as const;
  const rows = entries.map((e) => cols.map((c) => `"${e[c] ?? ''}"`).join(','));
  return `${cols.join(',')}\n${rows.join('\n')}\n`;
}

export function writeJournal(dir: string, name: string, entries: readonly JournalEntry[]) {
  mkdirSync(dir, { recursive: true });
  writeSafe(join(dir, `${name}.json`), JSON.stringify(entries, null, 2));
  writeSafe(join(dir, `${name}.csv`), journalCsv(entries));
}

/** Busca as velas novas, repete tudo e devolve as linhas novas do diário. */
export async function updatePaper(
  dir: string,
  config: BotConfig,
  now: number,
  fetchFn?: typeof fetch,
) {
  mkdirSync(dir, { recursive: true });
  const interval = INTERVAL_MS[config.market.interval];
  const current = Math.floor(now / interval) * interval;
  const state: PaperState = loadState(dir) ?? {
    config,
    startedAt: now,
    tradeFrom: current,
    commands: [],
    late: [],
    reported: 0,
  };
  const candles = loadCandles(dir, state.config);
  const lastKnown = candles.at(-1)?.t;
  const fresh = await fetchCandles({
    symbol: state.config.market.symbol,
    interval: state.config.market.interval,
    intervalMs: interval,
    startTime: lastKnown !== undefined ? lastKnown + interval : current - WARMUP_CANDLES * interval,
    now,
    ...(fetchFn ? { fetchFn } : {}),
  });
  for (const c of fresh) {
    candles.push(c);
    if (c.t >= state.tradeFrom && now - (c.t + interval) > interval) state.late.push(c.t);
  }
  const trader = replay(state, candles);
  const news = trader.journal.slice(state.reported);
  state.reported = trader.journal.length;
  writeSafe(candlesFile(dir), toCsv(candles));
  saveState(dir, state);
  writeJournal(dir, 'diario', trader.journal);
  const last = candles.at(-1);
  return {
    state,
    trader,
    news,
    fetched: fresh.length,
    stale: !last || now - (last.t + interval) > interval,
  };
}
