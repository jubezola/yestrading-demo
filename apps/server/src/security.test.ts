import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, localHostAllowed } from './app';
import type { SaasConfig } from './saas';

const H = { 'x-yes-client': '1' };
const SAAS: SaasConfig = {
  idlePauseMs: 120_000,
  maxLive: 5,
  maxDatasets: 5,
  llmQuota: 1,
  publicUrl: null,
  legal: { name: 'Teste', taxId: '0', address: 'x', privacyEmail: 'a@example.com' },
};

let app: FastifyInstance | undefined;
let dataDir = '';
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'yes-sec-'));
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

const start = async (saas: SaasConfig | null) =>
  (app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir,
    saas,
    ...(saas ? { mailer: null, billing: null } : { auth: false }),
  }));

describe('host no modo local (DNS rebinding)', () => {
  it('aceita localhost e endereços IP, recusa nomes alheios', () => {
    for (const ok of ['127.0.0.1:4310', 'localhost:5173', '[::1]:4310', '192.168.0.10:4310'])
      expect(localHostAllowed(ok)).toBe(true);
    for (const bad of [
      'site.example',
      'site.example:4310',
      '127.0.0.1.site.example',
      '[x].example',
    ])
      expect(localHostAllowed(bad)).toBe(false);
  });

  it('não entrega os dados a um pedido com host alheio', async () => {
    await start(null);
    const get = (host: string) =>
      app!.inject({ method: 'GET', url: '/api/export', headers: { host } });
    expect((await get('site.example')).statusCode).toBe(403);
    expect((await get('127.0.0.1:4310')).statusCode).toBe(200);
  });
});

describe('SaaS', () => {
  it('o limite de tentativas não muda com um X-Forwarded-For inventado', async () => {
    await start(SAAS);
    const codes: number[] = [];
    for (let i = 0; i < 15; i++) {
      const res = await app!.inject({
        method: 'POST',
        url: '/api/auth/login',
        // o proxy acrescenta o IP verdadeiro no fim; o que vem antes é escrito pelo cliente
        headers: { ...H, 'x-forwarded-for': `198.51.100.${i + 1}, 203.0.113.50` },
        payload: { username: 'alguem', password: 'senha-errada-1' },
      });
      codes.push(res.statusCode);
    }
    expect(codes.filter((c) => c === 429)).toHaveLength(5);
  });

  const login = (forwarded: string) =>
    app!.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...H, 'x-forwarded-for': forwarded },
      payload: { username: 'alguem', password: 'senha-errada-1' },
    });

  it('cada cliente atrás do proxy tem o seu próprio limite', async () => {
    await start(SAAS);
    for (let i = 0; i < 12; i++) await login('203.0.113.50');
    expect((await login('203.0.113.50')).statusCode).toBe(429);
    expect((await login('203.0.113.99')).statusCode).not.toBe(429);
  });

  it('com 2 proxies configurados vale o IP antes do último', async () => {
    await start({ ...SAAS, proxyHops: 2 });
    for (let i = 0; i < 12; i++) await login('203.0.113.50, 192.0.2.1');
    expect((await login('203.0.113.50, 192.0.2.1')).statusCode).toBe(429);
    expect((await login('203.0.113.99, 192.0.2.1')).statusCode).not.toBe(429);
  });

  async function signupWithShot() {
    const reg = await app!.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: H,
      payload: {
        username: 'aluna',
        password: 'senha-forte-123',
        name: 'Aluna',
        email: 'aluna@example.com',
        consents: { terms: true, privacy: true, risk: true },
      },
    });
    const cookie = String(reg.headers['set-cookie']).split(';')[0]!;
    const userId = reg.json<{ user: { id: string } }>().user.id;
    const [account] = await app!.store.listAccounts(userId);
    await app!.manager.startSession(userId, {
      symbol: 'WINSIM',
      seed: 'x',
      accountId: account!.id,
      speed: 1,
    });
    const [sessionId] = await app!.store.sessionIds(userId);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString('base64');
    await app!.inject({
      method: 'POST',
      url: '/api/journal/screenshot',
      headers: { ...H, cookie },
      payload: {
        sessionId,
        tradeId: 'T1',
        kind: 'entry',
        dataUrl: `data:image/png;base64,${png}`,
      },
    });
    return { cookie, file: join(dataDir, 'screenshots', sessionId!, 'T1-entry.png') };
  }

  it('excluir a conta apaga as imagens do diário', async () => {
    await start(SAAS);
    const { cookie, file } = await signupWithShot();
    expect(existsSync(file)).toBe(true);
    const del = await app!.inject({
      method: 'DELETE',
      url: '/api/account',
      headers: { ...H, cookie },
      payload: { password: 'senha-forte-123', confirm: 'EXCLUIR' },
    });
    expect(del.statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
  });
});
