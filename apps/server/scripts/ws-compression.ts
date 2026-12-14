// Quanto a compressão do WebSocket (permessage-deflate) economiza no fluxo real de mensagens de
// um pregão, e quanto custa. Compara: sem compressão; deflate por mensagem (sem contexto);
// deflate com contexto entre mensagens (janelas de 2^10 a 2^15). Uso: pnpm ... ws-compression
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { constants, createDeflateRaw, deflateRawSync } from 'node:zlib';
import { buildApp } from '../src/app';

const SPEED = Number(process.argv[2] ?? 60) as 60;
const app = await buildApp({
  dbUrl: ':memory:',
  startClock: false,
  dataDir: join(tmpdir(), 'yes-wsc'),
});
const accs = await app.store.listAccounts('local');
const msgs: string[] = [];
app.manager.subscribe('local', (m) => msgs.push(JSON.stringify(m)));
await app.manager.startSession('local', {
  symbol: 'WINSIM',
  seed: 'wsc',
  accountId: accs.find((a) => a.currency === 'BRL')!.id,
  speed: SPEED,
});
app.manager.control('local', 'resume');
const TICKS = 20 * 120; // 2 min de relógio real
for (let i = 0; i < TICKS; i++) app.manager.tick();
await app.close();

const raw = msgs.reduce((a, m) => a + Buffer.byteLength(m), 0);
const t0 = performance.now();
const perMsg = msgs.reduce((a, m) => a + deflateRawSync(m, { level: 1 }).length, 0);
const tPerMsg = performance.now() - t0;

/** Deflate contínuo (contexto entre mensagens), com flush a cada mensagem, como o ws faz. */
async function streamed(windowBits: number, memLevel: number) {
  const d = createDeflateRaw({ level: 1, windowBits, memLevel });
  let out = 0;
  d.on('data', (c: Buffer) => (out += c.length));
  const t = performance.now();
  for (const m of msgs) {
    d.write(m);
    await new Promise<void>((r) => d.flush(constants.Z_SYNC_FLUSH, () => r()));
  }
  return { bytes: out, ms: performance.now() - t };
}

const secs = TICKS / 20;
const kbps = (b: number) => +(b / 1024 / secs).toFixed(2);
const rows: Record<string, unknown>[] = [
  { modo: 'sem compressão', 'KB/s': kbps(raw), razão: 1 },
  {
    modo: 'por mensagem',
    'KB/s': kbps(perMsg),
    razão: +(raw / perMsg).toFixed(1),
    'ms CPU': +tPerMsg.toFixed(0),
  },
];
for (const [wb, ml] of [
  [10, 2],
  [12, 4],
  [15, 8],
] as const) {
  const s = await streamed(wb, ml);
  rows.push({
    modo: `contexto 2^${wb} (memLevel ${ml})`,
    'KB/s': kbps(s.bytes),
    razão: +(raw / s.bytes).toFixed(1),
    'ms CPU': +s.ms.toFixed(0),
  });
}
console.log(`velocidade ${SPEED}x, ${msgs.length} mensagens em ${secs} s`);
console.table(rows);
