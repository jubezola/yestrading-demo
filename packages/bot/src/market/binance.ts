import type { Candle } from '../analysis/candles';

/**
 * Velas públicas da Binance (sem conta nem chave). Endpoint documentado em
 * github.com/binance/binance-spot-api-docs (rest-api.md e faqs/market_data_only.md).
 */
const BASE = 'https://data-api.binance.vision/api/v3/klines';
const PAGE = 1000;
const ATTEMPTS = 5;

export interface FetchOptions {
  symbol: string;
  interval: string;
  intervalMs: number;
  startTime: number;
  /** Agora: velas que ainda não fecharam ficam de fora. */
  now: number;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Um pedido, com espera crescente e limite de tentativas. Respeita Retry-After e para no 418. */
async function getPage(url: string, fetchFn: typeof fetch, sleep: (ms: number) => Promise<void>) {
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    let pause = 1000 * 2 ** (attempt - 1);
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) return (await res.json()) as unknown[][];
      failure = `HTTP ${res.status}`;
      if (res.status === 429) pause = Number(res.headers.get('retry-after') ?? 60) * 1000;
      else if (res.status < 500) throw Object.assign(new Error(failure), { fatal: true });
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e;
      failure = (e as Error).message;
    }
    if (attempt >= ATTEMPTS)
      throw new Error(`Sem dados depois de ${ATTEMPTS} tentativas: ${failure}`);
    await sleep(pause);
  }
}

export async function fetchCandles(o: FetchOptions): Promise<Candle[]> {
  const { fetchFn = fetch, sleep = wait } = o;
  const out: Candle[] = [];
  let from = o.startTime;
  while (from + o.intervalMs <= o.now) {
    const url = `${BASE}?symbol=${o.symbol}&interval=${o.interval}&startTime=${from}&limit=${PAGE}`;
    const rows = await getPage(url, fetchFn, sleep);
    for (const r of rows) {
      const t = Number(r[0]);
      if (t + o.intervalMs > o.now) continue; // ainda a formar-se
      if (out.length && t <= out.at(-1)!.t) continue;
      out.push({
        t,
        o: Number(r[1]),
        h: Number(r[2]),
        l: Number(r[3]),
        c: Number(r[4]),
        v: Number(r[5]),
      });
    }
    const last = rows.at(-1);
    if (rows.length < PAGE || !last) break;
    from = Number(last[0]) + o.intervalMs;
    await sleep(200); // folga entre páginas para ficar longe do limite de pedidos
  }
  return out;
}
