// Carga real de WebSocket: N alunos (modo SaaS), cada um com o pregão aberto e uma conexão
// WebSocket de verdade, com o relógio rodando. Mede CPU do processo, atraso do event loop e bytes
// recebidos pelos clientes (no fio, comprimidos ou não).
// Uso: pnpm --filter @yestrading/server ws-load <alunos> <velocidade> <com|sem>
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app';
import { newSessionToken, SESSION_TTL_MS, tokenHash } from '../src/auth';

if (process.argv[2] === 'clientes') await runClients();

const N = Number(process.argv[2] ?? 100);
const SPEED = Number(process.argv[3] ?? 60) as 60;
const COMPRESS = (process.argv[4] ?? 'com') === 'com';
const SECONDS = 30;

const app = await buildApp({
  dbUrl: ':memory:',
  dataDir: join(tmpdir(), 'yes-wsload'),
  wsCompression: COMPRESS,
  saas: {
    idlePauseMs: 600_000,
    maxLive: 100_000,
    maxDatasets: 20,
    llmQuota: 0,
    publicUrl: null,
    legal: { name: 'x', taxId: 'x', address: 'x', privacyEmail: 'x@x' },
  },
});
await app.listen({ host: '127.0.0.1', port: 0 });
const port = (app.server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

const tokens: string[] = [];
for (let i = 0; i < N; i++) {
  const id = await app.store.createUser({
    username: `ws${i}`,
    passwordHash: 'x',
    name: `Aluno ${i}`,
    role: 'aluno',
  });
  const token = newSessionToken();
  await app.store.createAuthSession(tokenHash(token), id, SESSION_TTL_MS);
  tokens.push(token);
  const acc = (await app.store.listAccounts(id)).find((a) => a.currency === 'BRL')!;
  const r = await app.manager.startSession(id, {
    symbol: i % 2 ? 'WINSIM' : 'LISSIM',
    seed: `wsl-${i}`,
    accountId: acc.id,
    speed: SPEED,
  });
  if (!r.ok) throw new Error(r.message);
  app.manager.control(id, 'resume');
}

// clientes em outros processos (como navegadores separados): a CPU medida é só a do servidor
const PROCS = 4;
const children = Array.from({ length: PROCS }, (_, k) =>
  fork(fileURLToPath(import.meta.url), ['clientes'], {
    execArgv: ['--import', 'tsx'],
    env: {
      ...process.env,
      YES_LOAD: JSON.stringify({
        base,
        tokens: tokens.filter((_, i) => i % PROCS === k),
        compress: COMPRESS,
      }),
    },
  }),
);
await Promise.all(children.map((c) => new Promise<void>((r) => c.once('message', () => r()))));
for (const c of children) c.send('reset');
const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
const cpu0 = process.cpuUsage();
const t0 = performance.now();
await new Promise((r) => setTimeout(r, SECONDS * 1000));
const cpu = process.cpuUsage(cpu0);
const wall = (performance.now() - t0) / 1000;
loop.disable();
const rss = process.memoryUsage().rss / 1024 / 1024;
const parts = await Promise.all(
  children.map((c) => {
    const p = new Promise<{ wireBytes: number; messages: number }>((r) =>
      c.once('message', (m) => r(m as { wireBytes: number; messages: number })),
    );
    c.send('stop');
    return p;
  }),
);
const wireBytes = parts.reduce((a, p) => a + p.wireBytes, 0);
const messages = parts.reduce((a, p) => a + p.messages, 0);
await app.close();

console.log(
  JSON.stringify({
    alunos: N,
    velocidade: SPEED,
    compressao: COMPRESS,
    cpuPctDeUmNucleo: +(((cpu.user + cpu.system) / 1e6 / wall) * 100).toFixed(1),
    eventLoopP99ms: +(loop.percentile(99) / 1e6).toFixed(1),
    eventLoopMaxMs: +(loop.max / 1e6).toFixed(1),
    kbPorAlunoPorSeg: +(wireBytes / 1024 / N / wall).toFixed(2),
    mbPorSegTotal: +(wireBytes / 1024 / 1024 / wall).toFixed(2),
    mensagensPorSeg: +(messages / wall).toFixed(0),
    rssMb: +rss.toFixed(0),
  }),
);
process.exit(0);

async function runClients(): Promise<never> {
  const { base, tokens, compress } = JSON.parse(process.env.YES_LOAD!) as {
    base: string;
    tokens: string[];
    compress: boolean;
  };
  let wireBytes = 0;
  let messages = 0;
  await Promise.all(
    tokens.map(
      (t) =>
        new Promise<WebSocket>((resolve, reject) => {
          const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, {
            headers: { cookie: `yes_sid=${t}`, origin: base },
            perMessageDeflate: compress,
          });
          // bytes no fio (antes da descompressão)
          ws.on('upgrade', (res) => res.socket.on('data', (c: Buffer) => (wireBytes += c.length)));
          ws.on('message', () => messages++);
          ws.on('open', () => resolve(ws));
          ws.on('error', reject);
        }),
    ),
  );
  process.send!('ready');
  process.on('message', (m) => {
    if (m === 'reset') {
      wireBytes = 0;
      messages = 0;
    } else if (m === 'stop') {
      process.send!({ wireBytes, messages }, () => process.exit(0));
    }
  });
  return new Promise<never>(() => {});
}
