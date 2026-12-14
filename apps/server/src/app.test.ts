import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';
import {
  accountSummarySchema,
  healthResponseSchema,
  journalRecordSchema,
  serverMessageSchema,
  type ServerMessage,
} from '@yestrading/shared';
import { buildApp } from './app';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const CHECKLIST = {
  setupId: 'pullback',
  reason: 'recuo na EMA 20 com volume menor',
  confidence: 4,
  emotion: 'calm',
};
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

interface Client {
  ws: WebSocket;
  got: ServerMessage[];
  waitFor(until: (m: ServerMessage) => boolean): Promise<ServerMessage>;
  send(m: unknown): void;
}

async function connect(
  opts: { heartbeatMs?: number; origin?: string; dbUrl?: string } = {},
): Promise<Client> {
  app = await buildApp({
    heartbeatMs: opts.heartbeatMs ?? 10_000,
    dbUrl: opts.dbUrl ?? ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-data'),
  });
  const addr = await app.listen({ host: '127.0.0.1', port: 0 });
  const ws = new WebSocket(
    addr.replace('http', 'ws') + '/ws',
    opts.origin ? { origin: opts.origin } : {},
  );
  const got: ServerMessage[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    got.push(serverMessageSchema.parse(JSON.parse(raw.toString())));
    for (const w of waiters) w();
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return {
    ws,
    got,
    send: (m) => ws.send(JSON.stringify(m)),
    waitFor: (until) =>
      new Promise((resolve, reject) => {
        let seen = 0;
        const check = () => {
          for (; seen < got.length; seen++) {
            if (until(got[seen]!)) {
              clearTimeout(t);
              resolve(got[seen]!);
              return;
            }
          }
        };
        const t = setTimeout(
          () => reject(new Error(`timeout; recebido: ${got.map((m) => m.type).join(',')}`)),
          4000,
        );
        waiters.push(check);
        check();
      }),
  };
}

describe('servidor: REST', () => {
  it('health, contas padrão e configurações', async () => {
    app = await buildApp({ dbUrl: ':memory:', startClock: false });
    const h = await app.inject({ method: 'GET', url: '/api/health' });
    expect(healthResponseSchema.parse(h.json()).status).toBe('ok');
    const accs = accountSummarySchema
      .array()
      .parse((await app.inject({ method: 'GET', url: '/api/accounts' })).json());
    expect(accs.map((a) => [a.currency, a.balanceMinor])).toEqual([
      ['BRL', 20_000_00],
      ['EUR', 10_000_00],
      ['USD', 10_000_00],
    ]);
    const s = (await app.inject({ method: 'GET', url: '/api/settings' })).json();
    expect(s.confirmOrders).toBe(false);
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: H,
      payload: { ...s, sounds: true },
    });
    expect(saved.json().sounds).toBe(true);
    // plano: fonte dos limites de risco
    const p = (await app.inject({ method: 'GET', url: '/api/plan' })).json();
    expect(p).toMatchObject({ riskPerTradePct: 0.01, disciplineMode: true });
    const bad = await app.inject({
      method: 'PUT',
      url: '/api/plan',
      headers: H,
      payload: { ...p, riskPerTradePct: 0.9 },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/plan',
      headers: H,
      payload: { ...p, maxTradesPerDay: 5 },
    });
    expect(ok.json().maxTradesPerDay).toBe(5);
    expect((await app.inject({ method: 'GET', url: '/api/plan' })).json().maxTradesPerDay).toBe(5);
  });

  it('CSRF: mutação sem o cabeçalho do cliente é recusada', async () => {
    app = await buildApp({ dbUrl: ':memory:', startClock: false });
    const r = await app.inject({ method: 'PUT', url: '/api/settings', payload: {} });
    expect(r.statusCode).toBe(403);
  });

  it('reset arquiva a conta e cria outra', async () => {
    app = await buildApp({ dbUrl: ':memory:', startClock: false });
    const [brl] = (await app.inject({ method: 'GET', url: '/api/accounts' })).json();
    const r = await app.inject({
      method: 'POST',
      url: `/api/accounts/${brl.id}/reset`,
      headers: H,
      payload: { initialMinor: 50_000_00 },
    });
    expect(r.statusCode).toBe(200);
    const accs = (await app.inject({ method: 'GET', url: '/api/accounts' })).json();
    expect(accs.find((a: { currency: string }) => a.currency === 'BRL')).toMatchObject({
      balanceMinor: 50_000_00,
    });
    expect(accs.some((a: { id: string }) => a.id === brl.id)).toBe(false);
  });
});

describe('servidor: WebSocket e pregão', () => {
  it('heartbeat, ping e mensagens fora do contrato', async () => {
    const c = await connect({ heartbeatMs: 20 });
    await c.waitFor((m) => m.type === 'session.none');
    await c.waitFor((m) => m.type === 'heartbeat' && m.seq >= 2);
    c.send({ type: 'ping', id: 'abc' });
    expect(await c.waitFor((m) => m.type === 'pong')).toMatchObject({ id: 'abc' });
    c.send({ type: 'buy', qty: 1e9 });
    expect(await c.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'invalid_message' });
    c.ws.terminate();
  });

  it('WS recusa origem não permitida', async () => {
    await expect(connect({ origin: 'https://evil.example' })).rejects.toThrow(/403/);
  });

  it('opera WINSIM com bracket do início ao fim e grava o resultado na conta', async () => {
    const c = await connect();
    const accs = (await app!.inject({ method: 'GET', url: '/api/accounts' })).json();
    const brl = accs.find((a: { currency: string }) => a.currency === 'BRL');
    c.send({
      type: 'session.start',
      symbol: 'WINSIM',
      seed: 'teste-ws',
      accountId: brl.id,
      speed: 60,
    });
    const snap = await c.waitFor((m) => m.type === 'session.snapshot');
    if (snap.type !== 'session.snapshot') throw new Error();
    expect(snap.meta.symbol).toBe('WINSIM');
    expect(snap.bars.length).toBe(1);
    // histórico do stack de tempos: colado no dia anterior do pregão, antes da abertura
    expect(snap.history.source).toBe('synthetic');
    expect(snap.history.bars['1D']).toHaveLength(120);
    expect(snap.history.bars['1D'].at(-1)).toMatchObject({
      close: snap.meta.prevClose,
      high: snap.meta.prevHigh,
      low: snap.meta.prevLow,
    });
    expect(snap.history.bars['5m'].at(-1)!.time).toBeLessThan(snap.meta.openEpochMs / 1000);
    const last = snap.market.last;

    // preço fora do tick é recusado antes do motor
    c.send({
      type: 'order.place',
      requestId: 'r0',
      order: {
        kind: 'bracket',
        side: 'buy',
        qty: 1,
        entryType: 'market',
        stop: last - 301,
        target: last + 600,
      },
    });
    expect(
      await c.waitFor((m) => m.type === 'command.result' && m.requestId === 'r0'),
    ).toMatchObject({ ok: false, reason: 'invalid_price' });

    // modo disciplina (padrão do plano): sem checklist não abre posição
    const bracket = {
      kind: 'bracket',
      side: 'buy',
      qty: 2,
      entryType: 'market',
      stop: last - 300,
      target: last + 600,
    };
    c.send({ type: 'order.place', requestId: 'r-no-check', order: bracket });
    expect(
      await c.waitFor((m) => m.type === 'command.result' && m.requestId === 'r-no-check'),
    ).toMatchObject({ ok: false, reason: 'checklist_required' });

    c.send({ type: 'order.place', requestId: 'r1', checklist: CHECKLIST, order: bracket });
    const res = await c.waitFor((m) => m.type === 'command.result' && m.requestId === 'r1');
    expect(res).toMatchObject({ ok: true });
    const upd = await c.waitFor((m) => m.type === 'session.update' && m.position !== null);
    if (upd.type !== 'session.update') throw new Error();
    expect(upd.position!.qty).toBe(2);
    expect(upd.orders.map((o) => o.role).sort()).toEqual(['stop', 'target']);

    // relógio: avança o pregão até o fim
    const mgr = app!.manager;
    for (let i = 0; i < 40_000 && mgr.hasLive('local'); i++) mgr.tick();
    const end = await c.waitFor((m) => m.type === 'session.update' && m.state.status === 'ended');
    if (end.type !== 'session.update') throw new Error();
    expect(end.position).toBeNull();
    await new Promise((r) => setTimeout(r, 100)); // gravação assíncrona do fim da sessão

    const after = (await app!.inject({ method: 'GET', url: '/api/accounts' })).json();
    const brlAfter = after.find((a: { currency: string }) => a.currency === 'BRL');
    expect(brlAfter.balanceMinor).toBe(end.account.cashMinor);
    expect(brlAfter.balanceMinor).not.toBe(20_000_00);

    // diário: um registro por trade, com checklist e aderência ao plano
    const journal = (await app!.inject({ method: 'GET', url: '/api/journal' })).json();
    expect(journal).toHaveLength(1);
    const rec = journalRecordSchema.parse(journal[0]);
    expect(rec).toMatchObject({
      symbol: 'WINSIM',
      setupId: 'pullback',
      emotion: 'calm',
      confidence: 4,
      entryQty: 2,
    });
    // entrou no primeiro minuto: o plano pede para evitar os 5 primeiros
    expect(rec.violations).toContain('opening_window');
    expect(rec.adherent).toBe(false);
    expect(20_000_00 + rec.netAccountMinor).toBe(brlAfter.balanceMinor);

    const patch = await app!.inject({
      method: 'PATCH',
      url: '/api/journal/' + encodeURIComponent(rec.id),
      headers: H,
      payload: { lesson: 'Esperar os 5 minutos.' },
    });
    expect(patch.statusCode).toBe(200);

    // screenshot: só PNG e só caminhos válidos
    const shot = await app!.inject({
      method: 'POST',
      url: '/api/journal/screenshot',
      headers: H,
      payload: { sessionId: rec.sessionId, tradeId: rec.tradeId, kind: 'entry', dataUrl: PNG },
    });
    expect(shot.statusCode).toBe(200);
    const img = await app!.inject({
      method: 'GET',
      url: `/api/screenshots/${rec.sessionId}/${rec.tradeId}-entry.png`,
    });
    expect(img.headers['content-type']).toBe('image/png');
    const evil = await app!.inject({
      method: 'GET',
      url: `/api/screenshots/${rec.sessionId}/..%2F..%2Fyestrading.db`,
    });
    expect(evil.statusCode).toBe(400);
    const notPng = await app!.inject({
      method: 'POST',
      url: '/api/journal/screenshot',
      headers: H,
      payload: {
        sessionId: rec.sessionId,
        tradeId: rec.tradeId,
        kind: 'exit',
        dataUrl: 'data:image/png;base64,AAAAAAAAAAAA',
      },
    });
    expect(notPng.statusCode).toBe(400);
    const after2 = (await app!.inject({ method: 'GET', url: '/api/journal' })).json();
    expect(after2[0]).toMatchObject({
      lesson: 'Esperar os 5 minutos.',
      screenshots: { entry: true, exit: false },
    });
    c.ws.terminate();
  }, 60_000);

  it('servidor reiniciado retoma o pregão pelo replay da seed + comandos', async () => {
    const dbUrl = `file:${join(tmpdir(), `yes-restore-${Date.now()}.db`).replace(/\\/g, '/')}`;
    let c = await connect({ dbUrl });
    const accs = (await app!.inject({ method: 'GET', url: '/api/accounts' })).json();
    c.send({
      type: 'session.start',
      symbol: 'LISSIM',
      seed: 'restore',
      accountId: accs.find((a: { currency: string }) => a.currency === 'EUR').id,
      speed: 10,
    });
    const snap = await c.waitFor((m) => m.type === 'session.snapshot');
    if (snap.type !== 'session.snapshot') throw new Error();
    for (let i = 0; i < 200; i++) app!.manager.tick();
    c.send({
      type: 'order.place',
      requestId: 'r',
      checklist: CHECKLIST,
      order: { kind: 'single', side: 'buy', type: 'market', qty: 10 },
    });
    await c.waitFor((m) => m.type === 'command.result');
    for (let i = 0; i < 200; i++) app!.manager.tick();
    c.send({ type: 'session.control', action: 'pause' });
    const before = await c.waitFor((m) => m.type === 'session.update' && m.state.paused);
    await new Promise((r) => setTimeout(r, 100));
    c.ws.terminate();
    await app!.close();

    c = await connect({ dbUrl });
    const restored = await c.waitFor((m) => m.type === 'session.snapshot');
    if (restored.type !== 'session.snapshot' || before.type !== 'session.update') throw new Error();
    expect(restored.market.step).toBe(before.market.step);
    expect(restored.position).toEqual(before.position);
    expect(restored.account).toEqual(before.account);
    c.ws.terminate();
  }, 60_000);
});
