import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ServerMessage } from '@yestrading/shared';
import { buildApp } from './app';
import type { CoachEnv } from './coach/service';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const RULES: CoachEnv = {
  provider: 'rules',
  model: null,
  ollamaUrl: 'http://127.0.0.1:1',
  openaiUrl: 'http://127.0.0.1:1/v1',
  openaiKey: null,
  anthropicKey: null,
};

/** CSV no formato do Profit: 2 dias, 1 min, mais recente primeiro. */
function profitCsv(): string {
  const rows: string[] = [];
  const fmt = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  for (const [date, base] of [
    ['26/11/2026', 128_000],
    ['27/11/2026', 130_000],
  ] as const) {
    for (let m = 0; m < 90; m++) {
      const o = base + (m % 10) * 25;
      const hh = String(9 + Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      rows.push(
        `WINZ26;${date};${hh}:${mm}:00;${fmt(o)};${fmt(o + 60)};${fmt(o - 40)};${fmt(o + 25)};${fmt(1_000_000)};300`,
      );
    }
  }
  return (
    'Ativo;Data;Hora;Abertura;Máximo;Mínimo;Fechamento;Volume;Quantidade\n' +
    rows.reverse().join('\n')
  );
}

const api = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app!.inject({
    method,
    url,
    headers: H,
    payload: payload ?? (method === 'GET' ? undefined : {}),
  });
  return { status: res.statusCode, body: res.json() };
};

describe('replay de CSV no servidor', () => {
  it('importa, abre o pregão do dia, avança barra a barra, opera, retoma e o coach analisa', async () => {
    const dbFile = join(tmpdir(), `yes-replay-${process.pid}.db`);
    rmSync(dbFile, { force: true });
    const opts = {
      dbUrl: `file:${dbFile.replace(/\\/g, '/')}`,
      startClock: false,
      dataDir: join(tmpdir(), 'yes-test-replay'),
      coach: RULES,
    };
    app = await buildApp(opts);

    // erros de importação com mensagem
    expect(
      (
        await api('POST', '/api/datasets', {
          name: 'x',
          symbol: 'WINSIM',
          timeZone: 'Marte/Base',
          csv: 'a,b,c,d,e,f',
        })
      ).status,
    ).toBe(400);
    const bad = await api('POST', '/api/datasets', {
      name: 'x',
      symbol: 'WINSIM',
      timeZone: 'America/Sao_Paulo',
      csv: 'date,open,high,low,close\nontem,1,2,0,1\n',
    });
    expect(bad).toMatchObject({ status: 400, body: { error: 'no_bars' } });

    const imp = await api('POST', '/api/datasets', {
      name: 'WIN novembro',
      symbol: 'WINSIM',
      timeZone: 'America/Sao_Paulo',
      csv: profitCsv(),
    });
    expect(imp.status).toBe(200);
    expect(imp.body).toMatchObject({ format: 'profit', intervalSec: 60, bars: 180 });
    expect(imp.body.days.map((d: { date: string }) => d.date)).toEqual([
      '2026-11-26',
      '2026-11-27',
    ]);
    const list = (await api('GET', '/api/datasets')).body;
    expect(list).toHaveLength(1);
    expect(list[0].barsJson).toBeUndefined(); // a lista não carrega as barras

    const got: ServerMessage[] = [];
    app.manager.subscribe('local', (m) => got.push(m));
    const accs = (await api('GET', '/api/accounts')).body as Array<{
      id: string;
      currency: string;
    }>;
    const brl = accs.find((a) => a.currency === 'BRL')!;
    const started = await app.manager.startSession('local', {
      symbol: 'IGNORADO',
      seed: 'replay-1',
      accountId: brl.id,
      speed: 1,
      replay: { datasetId: imp.body.id, date: '2026-11-27' },
    });
    expect(started).toEqual({ ok: true });
    const snap = got.find((m) => m.type === 'session.snapshot');
    if (snap?.type !== 'session.snapshot') throw new Error('sem snapshot');
    expect(snap.meta).toMatchObject({
      symbol: 'WINSIM',
      calendar: [],
      replay: {
        name: 'WIN novembro',
        date: '2026-11-27',
        intervalSec: 60,
        dataEndStep: 90 * 60 - 1,
      },
    });
    expect(snap.market.last).toBe(130_000); // abertura da primeira barra
    expect(snap.meta.prevClose).toBe(128_000 + 9 * 25 + 25); // fechamento do dia anterior no arquivo
    // stack de tempos: o dia anterior do arquivo vira o histórico (dados reais, não sintéticos)
    expect(snap.history.source).toBe('replay');
    expect(snap.history.bars['1D']).toHaveLength(1);
    expect(snap.history.bars['1D'][0]!.close).toBe(snap.meta.prevClose);
    expect(snap.history.bars['1D'][0]!.time).toBeLessThan(snap.meta.openEpochMs / 1000);
    expect(snap.history.bars['5m']).toHaveLength(18);

    // barra a barra: cada comando avança até o início da próxima barra
    app.manager.control('local', 'pause');
    app.manager.control('local', 'bar');
    app.manager.control('local', 'bar');
    const sim = (
      app.manager as unknown as { live: Map<string, { sim: { step: number } }> }
    ).live.get('local')!.sim;
    expect(sim.step).toBe(119);

    const res = app.manager.command('local', {
      type: 'order.place',
      requestId: 'r1',
      checklist: { setupId: 'orb', reason: 'teste de replay', confidence: 3, emotion: 'calm' },
      order: { kind: 'single', side: 'buy', type: 'market', qty: 1, tif: 'day' },
    });
    expect(res).toMatchObject({ ok: true });
    for (let i = 0; i < 10; i++) app.manager.control('local', 'bar');
    app.manager.command('local', { type: 'position.flatten', requestId: 'f' });
    await new Promise((r) => setTimeout(r, 150));

    // servidor reinicia: a sessão de replay é retomada pelo log + o mesmo dia montado das barras
    await app.close();
    app = await buildApp(opts);
    const resumed = (
      app.manager as unknown as { live: Map<string, { sim: { step: number; trades: unknown[] } }> }
    ).live.get('local')!.sim;
    expect(resumed.step).toBe(sim.step);
    expect(resumed.trades).toHaveLength(1);

    // coach sobre o trade do replay
    const journal = (await api('GET', '/api/journal')).body as Array<{ id: string }>;
    expect(journal).toHaveLength(1);
    const a = (await api('GET', `/api/coach/trade/${encodeURIComponent(journal[0]!.id)}`)).body;
    expect(a.entryContext).not.toBeNull();
    expect(a.counterfactuals.length).toBeGreaterThan(0);

    // não apaga com pregão em andamento; depois de encerrar, apaga e o coach degrada sem erro
    expect((await api('DELETE', `/api/datasets/${imp.body.id}`)).status).toBe(409);
    app.manager.control('local', 'end');
    await new Promise((r) => setTimeout(r, 150));
    expect((await api('DELETE', `/api/datasets/${imp.body.id}`)).status).toBe(200);
    const after = await api('GET', `/api/coach/trade/${encodeURIComponent(journal[0]!.id)}`);
    expect(after.status).toBe(404);
    expect((await api('GET', '/api/coach/debrief?period=day')).body.n).toBe(1);
    await app.close();
    app = undefined;
    try {
      rmSync(dbFile, { force: true });
    } catch {
      // no Windows o arquivo pode ficar preso alguns instantes depois de fechar; é temporário
    }
  }, 60_000);
});
