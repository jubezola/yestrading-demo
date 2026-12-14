import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const make = async (auth = false) => {
  const a = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-backup'),
    auth,
  });
  apps.push(a);
  return a;
};

/** Um pregão curto com um trade fechado e um plano personalizado. */
async function withData(a: FastifyInstance, userId = 'local') {
  const plan = await a.store.getPlan(userId);
  await a.store.savePlan(userId, { ...plan, name: 'Plano exportado' });
  const accs = await a.store.listAccounts(userId);
  const brl = accs.find((x) => x.currency === 'BRL')!;
  await a.manager.startSession(userId, {
    symbol: 'WINSIM',
    seed: 'backup',
    accountId: brl.id,
    speed: 60,
  });
  for (let i = 0; i < 200; i++) a.manager.tick();
  a.manager.command(userId, {
    type: 'order.place',
    requestId: 'r',
    checklist: { setupId: 'orb', reason: 'teste de backup', confidence: 3, emotion: 'calm' },
    order: { kind: 'single', side: 'buy', type: 'market', qty: 1, tif: 'day' },
  });
  a.manager.tick();
  a.manager.command(userId, { type: 'position.flatten', requestId: 'f' });
  a.manager.control(userId, 'end');
  await new Promise((r) => setTimeout(r, 150));
  return brl.id;
}

describe('export / import', () => {
  it('backup completo restaura plano, contas com saldo, sessões e diário em outra instalação', async () => {
    const a = await make();
    const accId = await withData(a);
    const balance = (await a.store.listAccounts('local')).find((x) => x.id === accId)!.balanceMinor;
    const exp = await a.inject({ method: 'GET', url: '/api/export' });
    expect(exp.headers['content-disposition']).toMatch(/attachment; filename="yestrading-backup-/);
    const backup = exp.json();
    expect(backup).toMatchObject({ app: 'yestrading', v: 1 });
    expect(backup.tables.journalEntries).toHaveLength(1);
    expect(backup.tables.ledgerEntries.length).toBeGreaterThan(0);

    const b = await make();
    const imp = await b.inject({ method: 'POST', url: '/api/import', headers: H, payload: backup });
    expect(imp.json()).toMatchObject({
      ok: true,
      counts: { accounts: 3, sessions: 1, journal: 1 },
    });
    expect((await b.inject({ method: 'GET', url: '/api/plan' })).json().name).toBe(
      'Plano exportado',
    );
    const accs = (await b.inject({ method: 'GET', url: '/api/accounts' })).json() as Array<{
      id: string;
      balanceMinor: number;
    }>;
    expect(accs.find((x) => x.id === accId)!.balanceMinor).toBe(balance);
    expect((await b.inject({ method: 'GET', url: '/api/journal' })).json()).toHaveLength(1);
    // importar de novo (mesmo usuário) substitui, não duplica
    await b.inject({ method: 'POST', url: '/api/import', headers: H, payload: backup });
    expect((await b.inject({ method: 'GET', url: '/api/journal' })).json()).toHaveLength(1);
  }, 60_000);

  it('recusa arquivo inválido, pregão em andamento e backup de outro usuário do mesmo servidor', async () => {
    const a = await make(true);
    const reg = async (username: string) => {
      const r = await a.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: H,
        payload: { username, password: 'senha-forte-123', name: username },
      });
      return {
        id: r.json().user.id as string,
        cookie: String(r.headers['set-cookie']).split(';')[0]!,
      };
    };
    const ana = await reg('ana');
    const bia = await reg('bia');
    await withData(a, ana.id);
    const backup = (
      await a.inject({ method: 'GET', url: '/api/export', headers: { cookie: ana.cookie } })
    ).json();

    const bad = await a.inject({
      method: 'POST',
      url: '/api/import',
      headers: { ...H, cookie: bia.cookie },
      payload: { app: 'outro' },
    });
    expect(bad.statusCode).toBe(400);
    const clash = await a.inject({
      method: 'POST',
      url: '/api/import',
      headers: { ...H, cookie: bia.cookie },
      payload: backup,
    });
    expect(clash.json()).toMatchObject({
      message: 'Esse backup já pertence a outro usuário deste servidor.',
    });
    // nada da Ana vazou para a Bia
    expect(
      (
        await a.inject({ method: 'GET', url: '/api/journal', headers: { cookie: bia.cookie } })
      ).json(),
    ).toHaveLength(0);

    const accs = await a.store.listAccounts(ana.id);
    await a.manager.startSession(ana.id, {
      symbol: 'WINSIM',
      seed: 'x',
      accountId: accs[0]!.id,
      speed: 1,
    });
    const running = await a.inject({
      method: 'POST',
      url: '/api/import',
      headers: { ...H, cookie: ana.cookie },
      payload: backup,
    });
    expect(running.statusCode).toBe(409);
  }, 60_000);
});
