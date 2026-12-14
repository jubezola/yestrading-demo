import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { saasFromEnv, type SaasConfig } from './saas';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const LEGAL = {
  name: 'Empresa Teste Ltda.',
  taxId: '00.000.000/0001-00',
  address: 'Rua Teste, 1, São Paulo',
  privacyEmail: 'privacidade@exemplo.test',
};
const SAAS: SaasConfig = {
  idlePauseMs: 120_000,
  maxLive: 200,
  maxDatasets: 20,
  llmQuota: 200,
  publicUrl: null,
  legal: LEGAL,
};
const LEGAL_ENV = {
  YES_LEGAL_NAME: LEGAL.name,
  YES_LEGAL_TAX_ID: LEGAL.taxId,
  YES_LEGAL_ADDRESS: LEGAL.address,
  YES_PRIVACY_EMAIL: LEGAL.privacyEmail,
};

let clock = Date.parse('2026-12-02T13:00:00Z');
async function setup(saas: Partial<SaasConfig> = {}) {
  clock = Date.parse('2026-12-02T13:00:00Z');
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-saas'),
    saas: { ...SAAS, ...saas },
    now: () => clock,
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
  };
}

export const SIGNUP = {
  name: 'Aluna',
  password: 'senha-forte-123',
  role: 'aluno',
  consents: { terms: true, privacy: true, risk: true, emotionalData: true },
};

/** Linha do pregão do usuário direto no banco (para ver o que foi gravado). */
async function sessionRow(userId: string) {
  const store = app!.manager['store'];
  const rows = await store.db.select().from(store.t.sessions);
  return rows.find((r) => r.userId === userId);
}

async function signup(username: string, extra: Record<string, unknown> = {}) {
  const c = client();
  const r = await c.req('POST', '/api/auth/register', {
    ...SIGNUP,
    username,
    email: `${username}@exemplo.test`,
    ...extra,
  });
  expect(r.status).toBe(200);
  return { c, r, id: r.body.user.id as string };
}

describe('configuração do modo SaaS', () => {
  it('só com YES_MODE=saas; exige o controlador dos dados; limites com padrão e override', () => {
    expect(saasFromEnv({})).toBeNull();
    expect(() => saasFromEnv({ YES_MODE: 'saas' })).toThrow(/YES_LEGAL_NAME/);
    expect(saasFromEnv({ YES_MODE: 'saas', ...LEGAL_ENV })).toEqual(SAAS);
    expect(
      saasFromEnv({
        YES_MODE: 'saas',
        ...LEGAL_ENV,
        YES_MAX_LIVE_SESSIONS: '5',
        YES_IDLE_PAUSE_SEC: 'x',
      }),
    ).toMatchObject({ maxLive: 5, idlePauseMs: 120_000 });
  });
});

describe('modo SaaS', () => {
  it('login obrigatório, sem usuário local para assumir, cookie Secure e HSTS', async () => {
    await setup();
    const anon = client();
    expect((await anon.req('GET', '/api/accounts')).status).toBe(401);
    const me = await anon.req('GET', '/api/auth/me');
    expect(me.body).toMatchObject({ mode: 'login', saas: true, user: null, canAdoptLocal: false });
    expect(me.headers['strict-transport-security']).toContain('max-age=');

    // pedir para assumir os dados "locais" não tem efeito: não existe usuário local no SaaS
    const { c, r } = await signup('aluna', { adoptLocal: true });
    expect(r.body.user.id).not.toBe('local');
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly/i);
    expect(String(r.headers['set-cookie'])).toMatch(/Secure/i);
    expect((await c.req('GET', '/api/accounts')).body).toHaveLength(3);
  });

  it('limite de datasets de replay por conta', async () => {
    await setup({ maxDatasets: 1 });
    const { c } = await signup('aluna');
    const csv =
      'date,open,high,low,close,volume\n' +
      Array.from({ length: 30 }, (_, i) => {
        const p = 130_000 + i * 10;
        return `2026-11-27 ${String(9 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')},${p},${p + 50},${p - 50},${p + 10},1000`;
      }).join('\n');
    const body = { name: 'a', symbol: 'WINSIM', timeZone: 'America/Sao_Paulo', csv };
    expect((await c.req('POST', '/api/datasets', body)).status).toBe(200);
    const second = await c.req('POST', '/api/datasets', { ...body, name: 'b' });
    expect(second).toMatchObject({ status: 409, body: { error: 'quota' } });
  });

  it('pausa o pregão de quem fechou todas as abas e limita pregões simultâneos', async () => {
    await setup({ idlePauseMs: 60_000, maxLive: 1 });
    const a = await signup('aluna');
    const b = await signup('bruno');
    const accA = (await a.c.req('GET', '/api/accounts')).body[0].id as string;
    const accB = (await b.c.req('GET', '/api/accounts')).body[0].id as string;
    const m = app!.manager;
    const start = (userId: string, accountId: string) =>
      m.startSession(userId, { symbol: 'WINSIM', seed: 's1', accountId, speed: 1 });

    expect(await start(a.id, accA)).toMatchObject({ ok: true });
    // servidor no limite: outro usuário não abre; o mesmo usuário pode trocar de pregão
    expect(await start(b.id, accB)).toMatchObject({ ok: false });
    expect(await start(a.id, accA)).toMatchObject({ ok: true });

    const paused = () => m.liveState(a.id)?.paused;
    m.control(a.id, 'resume');
    expect(paused()).toBe(false);
    // recém-aberto sem nenhuma aba ainda: a ausência conta a partir da abertura
    m.tick();
    expect(paused()).toBe(false);
    // com uma aba aberta, não pausa por inatividade
    const off = m.subscribe(a.id, () => {});
    clock += 10 * 60_000;
    m.tick();
    expect(paused()).toBe(false);
    off();
    // sem nenhuma aba: depois do tempo limite, pausa
    clock += 59_000;
    m.tick();
    expect(paused()).toBe(false);
    clock += 2_000;
    m.tick();
    expect(paused()).toBe(true);
  });
});

describe('LGPD / RGPD no SaaS', () => {
  it('cadastro exige termos (18+), privacidade e risco; registra a versão aceita', async () => {
    await setup();
    const c = client();
    const base = { ...SIGNUP, username: 'aluna', email: 'aluna@exemplo.test' };
    const none = await c.req('POST', '/api/auth/register', { ...base, consents: undefined });
    expect(none).toMatchObject({ status: 400, body: { error: 'consent_required' } });
    const noRisk = await c.req('POST', '/api/auth/register', {
      ...base,
      consents: { ...SIGNUP.consents, risk: false },
    });
    expect(noRisk).toMatchObject({ status: 400, body: { error: 'consent_required' } });

    // textos legais públicos, com o controlador configurado
    const legal = await client().req('GET', '/api/legal');
    expect(legal.body).toMatchObject({ saas: true, legal: LEGAL });

    const { c: a } = await signup('aluna', {
      consents: { ...SIGNUP.consents, emotionalData: false },
    });
    const p = await a.req('GET', '/api/privacy');
    const byKind = Object.fromEntries(
      (p.body.consents as Array<{ kind: string; granted: boolean; version: string }>).map((x) => [
        x.kind,
        x,
      ]),
    );
    expect(byKind.terms).toMatchObject({ granted: true, version: p.body.versions.terms });
    expect(byKind.risk?.granted).toBe(true);
    expect(byKind.emotional_data?.granted).toBe(false);
  });

  it('sem consentimento o estado emocional não é guardado; retirar apaga o que havia', async () => {
    await setup();
    const sem = await signup('sem', { consents: { ...SIGNUP.consents, emotionalData: false } });
    const com = await signup('com');
    const m = app!.manager;
    const checklist = {
      setupId: 'pullback',
      reason: 'recuo na média',
      confidence: 4,
      emotion: 'calm',
    };

    const trade = async (u: { c: ReturnType<typeof client>; id: string }) => {
      const acc = (await u.c.req('GET', '/api/accounts')).body[0].id as string;
      await m.startSession(u.id, { symbol: 'WINSIM', seed: 's1', accountId: acc, speed: 60 });
      let last = 0;
      m.subscribe(u.id, (msg) => {
        if (msg.type === 'session.snapshot') last = msg.market.last;
      })();
      const res = m.command(u.id, {
        type: 'order.place',
        requestId: 'r1',
        checklist,
        order: {
          kind: 'bracket',
          side: 'buy',
          qty: 1,
          entryType: 'market',
          stop: last - 300,
          target: last + 600,
        },
      } as never);
      expect(res).toMatchObject({ ok: true });
      await m.stop(); // grava os checklists
      const s = await sessionRow(u.id);
      return Object.values(JSON.parse(s!.checklistsJson ?? '{}')) as Array<{
        emotion: string | null;
      }>;
    };
    expect((await trade(sem)).map((c) => c.emotion)).toEqual([null]);
    expect((await trade(com)).map((c) => c.emotion)).toEqual(['calm']);

    const off = await com.c.req('PUT', '/api/privacy/consents', {
      kind: 'emotional_data',
      granted: false,
    });
    expect(off.status).toBe(200);
    expect(off.body.erased).toBe(1);
    const s = await sessionRow(com.id);
    expect(Object.values(JSON.parse(s!.checklistsJson ?? '{}'))).toEqual([
      expect.objectContaining({ emotion: null }),
    ]);
  });

  it('excluir a conta exige a senha e apaga todos os dados do usuário', async () => {
    await setup();
    const a = await signup('aluna');
    const b = await signup('bruno');
    expect(
      (await a.c.req('DELETE', '/api/account', { password: 'errada', confirm: 'EXCLUIR' })).status,
    ).toBe(401);
    expect(
      (await a.c.req('DELETE', '/api/account', { password: SIGNUP.password, confirm: 'sim' }))
        .status,
    ).toBe(400);
    const del = await a.c.req('DELETE', '/api/account', {
      password: SIGNUP.password,
      confirm: 'EXCLUIR',
    });
    expect(del.status).toBe(200);
    expect((await a.c.req('GET', '/api/accounts')).status).toBe(401);
    const store = app!.manager['store'];
    expect(await store.getUser(a.id)).toBeNull();
    expect(await store.listAccounts(a.id)).toEqual([]);
    expect(await store.consentState(a.id)).toEqual([]);
    // os dados dos outros usuários ficam
    expect((await b.c.req('GET', '/api/accounts')).body).toHaveLength(3);
    // o nome de usuário fica livre de novo
    expect((await signup('aluna')).r.status).toBe(200);
  });
});

describe('novo aceite quando um texto legal muda de versão', () => {
  it('me aponta o que falta aceitar; aceitar registra a versão atual', async () => {
    await setup();
    const a = await signup('aluna');
    expect((await a.c.req('GET', '/api/auth/me')).body.reconsent).toEqual([]);
    // simula um aceite de uma versão antiga dos termos
    const store = app!.manager['store'];
    const { eq } = await import('drizzle-orm');
    await store.db
      .update(store.t.consents)
      .set({ version: '2000-01-01' })
      .where(eq(store.t.consents.kind, 'terms'));
    expect((await a.c.req('GET', '/api/auth/me')).body.reconsent).toEqual(['terms']);
    expect((await a.c.req('POST', '/api/privacy/accept')).body.accepted).toEqual(['terms']);
    expect((await a.c.req('GET', '/api/auth/me')).body.reconsent).toEqual([]);
  });
});
