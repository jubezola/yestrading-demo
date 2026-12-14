import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';
import { buildApp, CSP } from './app';
import { hashPassword, verifyPassword } from './auth';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };

async function setup(extra: Parameters<typeof buildApp>[0] = {}) {
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-auth'),
    auth: true,
    ...extra,
  });
  return app;
}

/** Cliente com cookie próprio (como um navegador). */
function client() {
  let cookie = '';
  return {
    async req(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
      const res = await app!.inject({
        method,
        url,
        headers: { ...H, ...(cookie ? { cookie } : {}) },
        payload: payload ?? (method === 'GET' ? undefined : {}),
      });
      const set = res.headers['set-cookie'];
      const first = Array.isArray(set) ? set[0] : set;
      if (first) cookie = first.split(';')[0]!;
      return { status: res.statusCode, body: res.json(), headers: res.headers };
    },
    get cookie() {
      return cookie;
    },
  };
}

describe('senhas (argon2id)', () => {
  it('hash no formato PHC, verificação e senha errada', async () => {
    const h = await hashPassword('senha-forte-123');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword('senha-forte-123', h)).toBe(true);
    expect(await verifyPassword('outra', h)).toBe(false);
    expect(await verifyPassword('x', 'lixo')).toBe(false);
  });
});

describe('modo com login', () => {
  it('sem sessão: 401 nas rotas, health e /api/auth/me públicos', async () => {
    await setup();
    const c = client();
    expect((await c.req('GET', '/api/accounts')).status).toBe(401);
    expect((await c.req('GET', '/api/health')).status).toBe(200);
    expect((await c.req('GET', '/api/auth/me')).body).toEqual({
      mode: 'login',
      saas: false,
      mail: false,
      reconsent: [],
      user: null,
      canAdoptLocal: true,
    });
  });

  it('cadastro, cookie httpOnly, login, logout e senha errada', async () => {
    await setup();
    const c = client();
    const reg = await c.req('POST', '/api/auth/register', {
      username: 'Ana.Silva',
      password: 'senha-forte-123',
      name: 'Ana',
    });
    expect(reg.status).toBe(200);
    expect(reg.body.user).toMatchObject({ username: 'ana.silva', role: 'aluno' });
    const sc = String(reg.headers['set-cookie']);
    expect(sc).toMatch(/yes_sid=/);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/SameSite=Strict/);
    expect((await c.req('GET', '/api/accounts')).body).toHaveLength(3);

    expect(
      (
        await c.req('POST', '/api/auth/register', {
          username: 'ana.silva',
          password: 'x'.repeat(8),
          name: 'B',
        })
      ).status,
    ).toBe(409);
    expect(
      (await c.req('POST', '/api/auth/register', { username: 'zé', password: '123', name: 'Z' }))
        .status,
    ).toBe(400);

    await c.req('POST', '/api/auth/logout');
    expect((await c.req('GET', '/api/accounts')).status).toBe(401);

    const bad = await c.req('POST', '/api/auth/login', {
      username: 'ana.silva',
      password: 'errada-123',
    });
    expect(bad).toMatchObject({ status: 401, body: { message: 'Usuário ou senha inválidos.' } });
    const none = await c.req('POST', '/api/auth/login', {
      username: 'ninguem',
      password: 'errada-123',
    });
    expect(none.body.message).toBe('Usuário ou senha inválidos.');
    expect(
      (
        await c.req('POST', '/api/auth/login', {
          username: 'ana.silva',
          password: 'senha-forte-123',
        })
      ).status,
    ).toBe(200);
    expect((await c.req('GET', '/api/auth/me')).body.user.username).toBe('ana.silva');
  });

  it('o primeiro usuário pode assumir os dados do modo local; os demais começam do zero', async () => {
    await setup();
    // dados do modo local: um plano salvo
    const local = await app!.store.getPlan('local');
    await app!.store.savePlan('local', { ...local, name: 'Plano do PC' });
    const a = client();
    const r = await a.req('POST', '/api/auth/register', {
      username: 'dono',
      password: 'senha-forte-123',
      name: 'Dono',
      adoptLocal: true,
    });
    expect(r.body.user.id).toBe('local');
    expect((await a.req('GET', '/api/plan')).body.name).toBe('Plano do PC');
    expect((await a.req('GET', '/api/auth/me')).body.canAdoptLocal).toBe(false);

    const b = client();
    const r2 = await b.req('POST', '/api/auth/register', {
      username: 'segundo',
      password: 'senha-forte-123',
      name: 'Segundo',
      adoptLocal: true,
    });
    expect(r2.body.user.id).not.toBe('local');
    expect((await b.req('GET', '/api/plan')).body.name).toBe('Meu plano');
  });

  it('dados isolados entre usuários', async () => {
    await setup();
    const a = client();
    const b = client();
    await a.req('POST', '/api/auth/register', {
      username: 'aluno.a',
      password: 'senha-forte-123',
      name: 'A',
    });
    await b.req('POST', '/api/auth/register', {
      username: 'aluno.b',
      password: 'senha-forte-123',
      name: 'B',
    });
    const plan = (await a.req('GET', '/api/plan')).body;
    expect((await a.req('PUT', '/api/plan', { ...plan, name: 'Plano da A' })).status).toBe(200);
    expect((await b.req('GET', '/api/plan')).body.name).toBe('Meu plano');
    const accA = (await a.req('GET', '/api/accounts')).body as Array<{ id: string }>;
    const accB = (await b.req('GET', '/api/accounts')).body as Array<{ id: string }>;
    expect(accA.map((x) => x.id)).not.toEqual(accB.map((x) => x.id));
    // B não reseta conta da A
    expect((await b.req('POST', `/api/accounts/${accA[0]!.id}/reset`)).status).toBe(404);
  });

  it('WebSocket: sem cookie é recusado; com cookie, conecta', async () => {
    await setup();
    const a = client();
    await a.req('POST', '/api/auth/register', {
      username: 'ws.user',
      password: 'senha-forte-123',
      name: 'W',
    });
    const addr = await app!.listen({ host: '127.0.0.1', port: 0 });
    const url = addr.replace('http', 'ws') + '/ws';
    const open = (headers: Record<string, string>) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(url, { headers });
        ws.on('message', (m) => {
          resolve(JSON.parse(String(m)).type);
          ws.close();
        });
        ws.on('unexpected-response', (_r, res) => resolve(`http ${res.statusCode}`));
        ws.on('error', () => resolve('error'));
      });
    expect(await open({})).toBe('http 401');
    expect(await open({ cookie: a.cookie })).toBe('hello');
    // mesma origem (front servido pelo próprio servidor na LAN) é aceita
    const host = addr.replace('http://', '');
    expect(await open({ cookie: a.cookie, origin: `http://${host}` })).toBe('hello');
    expect(await open({ cookie: a.cookie, origin: 'http://malicioso.example' })).toBe('http 403');
  });
});

describe('mentor', () => {
  it('convite, diário do aluno em leitura, comentários e permissões', async () => {
    await setup();
    const aluno = client();
    const mentor = client();
    const outro = client();
    const a = (
      await aluno.req('POST', '/api/auth/register', {
        username: 'aluno',
        password: 'senha-forte-123',
        name: 'Aluno',
      })
    ).body.user;
    await mentor.req('POST', '/api/auth/register', {
      username: 'mentora',
      password: 'senha-forte-123',
      name: 'Mentora',
      role: 'mentor',
    });
    await outro.req('POST', '/api/auth/register', {
      username: 'curioso',
      password: 'senha-forte-123',
      name: 'Curioso',
      role: 'mentor',
    });

    // um trade do aluno no diário
    const accs = (await aluno.req('GET', '/api/accounts')).body as Array<{
      id: string;
      currency: string;
    }>;
    const brl = accs.find((x) => x.currency === 'BRL')!;
    const mgr = app!.manager;
    await mgr.startSession(a.id, {
      symbol: 'WINSIM',
      seed: 'mentor',
      accountId: brl.id,
      speed: 60,
    });
    for (let i = 0; i < 200; i++) mgr.tick();
    mgr.command(a.id, {
      type: 'order.place',
      requestId: 'r',
      checklist: { setupId: 'orb', reason: 'rompimento claro', confidence: 3, emotion: 'calm' },
      order: { kind: 'single', side: 'buy', type: 'market', qty: 1, tif: 'day' },
    });
    mgr.tick();
    mgr.command(a.id, { type: 'position.flatten', requestId: 'f' });
    mgr.tick();
    await new Promise((r) => setTimeout(r, 100));
    const journal = (await aluno.req('GET', '/api/journal')).body as Array<{ id: string }>;
    expect(journal).toHaveLength(1);

    // aluno (não mentor) não resgata convite; mentor sem vínculo não vê nada
    const inv = (await aluno.req('POST', '/api/mentor/invite')).body;
    expect(inv.code).toMatch(/^[0-9A-F]{10}$/);
    expect((await mentor.req('GET', `/api/mentor/students/${a.id}/journal`)).status).toBe(404);
    expect((await mentor.req('GET', `/api/journal/${journal[0]!.id}/comments`)).status).toBe(404);
    expect((await aluno.req('POST', '/api/mentor/redeem', { code: inv.code })).status).toBe(403);

    expect(
      (await mentor.req('POST', '/api/mentor/redeem', { code: inv.code })).body.studentId,
    ).toBe(a.id);
    expect((await outro.req('POST', '/api/mentor/redeem', { code: inv.code })).status).toBe(404); // uso único
    expect((await mentor.req('GET', '/api/mentor')).body.students).toEqual([
      { id: a.id, name: 'Aluno', username: 'aluno' },
    ]);
    expect((await aluno.req('GET', '/api/mentor')).body.mentors[0].name).toBe('Mentora');

    const seen = (await mentor.req('GET', `/api/mentor/students/${a.id}/journal`)).body;
    expect(seen).toHaveLength(1);
    // mentor lê, mas não edita a lição nem opera pelo aluno
    const studentPlan = (await aluno.req('GET', '/api/plan')).body.name;
    await mentor.req('PUT', '/api/plan', { name: 'Plano da mentora' });
    expect((await aluno.req('GET', '/api/plan')).body.name).toBe(studentPlan);
    const patch = await app!.inject({
      method: 'PATCH',
      url: `/api/journal/${encodeURIComponent(journal[0]!.id)}`,
      headers: { ...H, cookie: mentor.cookie },
      payload: { lesson: 'não pode' },
    });
    expect(patch.statusCode).toBe(404);

    const jid = encodeURIComponent(journal[0]!.id);
    expect(
      (
        await mentor.req('POST', `/api/journal/${jid}/comments`, {
          text: 'Bom stop. Faltou esperar o candle fechar.',
        })
      ).status,
    ).toBe(200);
    expect(
      (await aluno.req('POST', `/api/journal/${jid}/comments`, { text: 'Anotado!' })).status,
    ).toBe(200);
    expect(
      (await outro.req('POST', `/api/journal/${jid}/comments`, { text: 'intrometido' })).status,
    ).toBe(404);
    const comments = (await aluno.req('GET', `/api/journal/${jid}/comments`)).body;
    expect(comments.map((c: { authorName: string }) => c.authorName)).toEqual(['Mentora', 'Aluno']);

    // aluno remove o mentor: acesso some
    await aluno.req(
      'DELETE',
      `/api/mentor/mentors/${(await aluno.req('GET', '/api/mentor')).body.mentors[0].id}`,
    );
    expect((await mentor.req('GET', `/api/mentor/students/${a.id}/journal`)).status).toBe(404);
  }, 60_000);
});

describe('front servido pelo servidor', () => {
  it('index.html com CSP e cabeçalhos de segurança', async () => {
    const dir = join(tmpdir(), 'yes-test-web');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>YeStrading</title>');
    await setup({ serveWeb: dir, auth: false });
    const res = await app!.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toBe(CSP);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toContain('YeStrading');
  });
});
