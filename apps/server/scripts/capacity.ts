// Capacidade do servidor SaaS: N alunos com pregão aberto e uma aba conectada cada.
// Mede o heap por pregão e o tempo de cada passo do relógio (orçamento: 50 ms por passo,
// para todos os pregões juntos). Uso: pnpm --filter @yestrading/server capacity [N] [velocidade]
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import { buildApp } from '../src/app';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
/** Heap + memória fora do heap (os preços do pregão ficam em typed arrays). */
const heapMb = () => {
  gc();
  gc();
  const m = process.memoryUsage();
  return (m.heapUsed + m.external) / 1024 / 1024;
};

const N = Number(process.argv[2] ?? 50);
const SPEED = Number(process.argv[3] ?? 1) as 1;
const NO_PERSIST = process.argv[4] === 'sem-gravar';
const NO_SCAN = process.argv[4] === 'sem-scanner';
const TICKS = 20 * 60 * 2; // 2 min de relógio real (20 passos por segundo)

const app = await buildApp({
  dbUrl: ':memory:',
  startClock: false,
  dataDir: join(tmpdir(), 'yes-capacity'),
  saas: {
    idlePauseMs: 120_000,
    maxLive: 100_000,
    maxDatasets: 20,
    llmQuota: 0,
    publicUrl: null,
    legal: { name: 'x', taxId: 'x', address: 'x', privacyEmail: 'x@x' },
  },
});
const store = app.store;
const mgr = app.manager;
if (NO_PERSIST) (mgr as unknown as { persist: () => Promise<void> }).persist = async () => {};
if (NO_SCAN) (mgr as unknown as { scan: () => void }).scan = () => {};

const base = heapMb();
let messages = 0;
let bytes = 0;
for (let i = 0; i < N; i++) {
  const id = await store.createUser({
    username: `cap${i}`,
    passwordHash: 'x',
    name: `Aluno ${i}`,
    role: 'aluno',
  });
  const acc = (await store.listAccounts(id)).find((a) => a.currency === 'BRL')!;
  const r = await mgr.startSession(id, {
    symbol: i % 2 ? 'WINSIM' : 'LISSIM',
    seed: `cap-${i}`,
    accountId: acc.id,
    speed: SPEED,
  });
  if (!r.ok) throw new Error(r.message);
  mgr.control(id, 'resume');
  // como o WebSocket: cada mensagem vira JSON
  mgr.subscribe(id, (m) => {
    messages++;
    bytes += JSON.stringify(m).length;
  });
}
const opened = heapMb();

const times: number[] = [];
for (let i = 0; i < TICKS; i++) {
  const t = performance.now();
  mgr.tick();
  times.push(performance.now() - t);
  if (i % 100 === 0) await new Promise((r) => setTimeout(r, 0)); // gravações assíncronas
}
const after = heapMb();
times.sort((a, b) => a - b);
const pct = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))]!;
const rss = process.memoryUsage().rss / 1024 / 1024;
await app.close();

const perSession = (after - base) / N;
console.log(
  JSON.stringify(
    {
      sessions: N,
      speed: SPEED,
      heapBaseMb: +base.toFixed(1),
      heapOpenedMb: +opened.toFixed(1),
      heapAfterMb: +after.toFixed(1),
      heapPerSessionMb: +perSession.toFixed(2),
      rssMb: +rss.toFixed(0),
      tickMs: { p50: +pct(0.5).toFixed(2), p99: +pct(0.99).toFixed(2), max: +pct(1).toFixed(2) },
      tickMsPerSessionP99: +(pct(0.99) / N).toFixed(3),
      messages,
      kbPerSessionPerSec: +(bytes / 1024 / N / (TICKS / 20)).toFixed(2),
    },
    null,
    2,
  ),
);
