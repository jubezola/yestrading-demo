import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';

/** Coleta de lixo forçada (sem precisar de --expose-gc na linha de comando). */
setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const heapMb = () => {
  gc();
  gc();
  return process.memoryUsage().heapUsed / 1024 / 1024;
};

/**
 * Aceite de performance da Fase 5: 2 h de relógio a 60x (144 mil ticks de 50 ms) sem vazamento.
 * Pregões de WINSIM em sequência, com trades e um assinante recebendo todas as mensagens,
 * como o WebSocket da interface. O heap, medido depois de coleta forçada, não pode crescer
 * com o número de pregões.
 */
describe('performance: sessão de 2 h a 60x', () => {
  it('heap estável ao longo de ~13 pregões seguidos', async () => {
    const dbFile = join(tmpdir(), `yes-perf-${process.pid}.db`);
    rmSync(dbFile, { force: true });
    const app = await buildApp({
      dbUrl: `file:${dbFile.split('\\').join('/')}`,
      startClock: false,
      dataDir: join(tmpdir(), 'yes-test-perf'),
    });
    const mgr = app.manager;
    const accs = await app.store.listAccounts('local');
    const brl = accs.find((a) => a.currency === 'BRL')!;
    let messages = 0;
    let lastUpdate = 0;
    mgr.subscribe('local', (m) => {
      messages++;
      if (m.type === 'session.update') lastUpdate = m.market.step;
    });
    const start = async (n: number) => {
      const r = await mgr.startSession('local', {
        symbol: 'WINSIM',
        seed: `perf-${n}`,
        accountId: brl.id,
        speed: 60,
      });
      expect(r.ok).toBe(true);
    };

    const TICKS = 2 * 3600 * 20; // 2 h de relógio, 20 ticks por segundo
    const samples: Array<{ tick: number; sessions: number; mb: number }> = [];
    let sessions = 1;
    await start(sessions);
    const t0 = performance.now();
    for (let i = 1; i <= TICKS; i++) {
      mgr.tick();
      // um trade a cada ~10 min de pregão: entra e zera
      if (i % 200 === 0 && mgr.hasLive('local')) {
        const r = mgr.command('local', {
          type: 'order.place',
          requestId: `r${i}`,
          checklist: { setupId: 'orb', reason: 'teste de carga', confidence: 3, emotion: 'calm' },
          order: { kind: 'single', side: 'buy', type: 'market', qty: 1, tif: 'day' },
        });
        if (r.type === 'command.result' && r.ok)
          mgr.command('local', { type: 'position.flatten', requestId: `f${i}` });
      }
      if (!mgr.hasLive('local')) {
        await new Promise((r) => setTimeout(r, 0)); // deixa as gravações assíncronas acontecerem
        await start(++sessions);
      }
      if (i % 12_000 === 0) {
        await new Promise((r) => setTimeout(r, 20));
        samples.push({ tick: i, sessions, mb: heapMb() });
      }
    }
    const secs = (performance.now() - t0) / 1000;
    await app.close();
    try {
      rmSync(dbFile, { force: true });
    } catch {
      // arquivo temporário preso no Windows
    }

    console.log(
      `[perf] ${sessions} pregões, ${messages} mensagens em ${secs.toFixed(1)} s; heap (MB): ${samples.map((s) => s.mb.toFixed(1)).join(' ')}`,
    );
    expect(sessions).toBeGreaterThanOrEqual(12);
    expect(lastUpdate).toBeGreaterThan(0);
    // depois do aquecimento, o heap não cresce com os pregões: diferença entre o primeiro e o
    // último terço menor que 15 MB e sem tendência de alta contínua
    const third = Math.floor(samples.length / 3);
    const avg = (xs: typeof samples) => xs.reduce((a, s) => a + s.mb, 0) / xs.length;
    const early = avg(samples.slice(1, 1 + third));
    const late = avg(samples.slice(-third));
    expect(late - early).toBeLessThan(15);
    const rising = samples.slice(1).filter((s, k) => s.mb > samples[k]!.mb + 2).length;
    expect(rising).toBeLessThan(samples.length - 2);
  }, 600_000);
});
