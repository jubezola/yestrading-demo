import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SMTPServer } from 'smtp-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import type { BillingEvent, PaymentProvider } from './billing/provider';
import { SmtpMailer, type MailMessage, type Mailer } from './mail';
import type { SaasConfig } from './saas';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const SAAS: SaasConfig = {
  idlePauseMs: 120_000,
  maxLive: 200,
  maxDatasets: 20,
  llmQuota: 10,
  publicUrl: 'https://app.test',
  legal: { name: 'Empresa', taxId: '0', address: 'Rua', privacyEmail: 'p@x.test' },
};
const SIGNUP = {
  name: 'Aluna',
  password: 'senha-forte-123',
  role: 'aluno',
  consents: { terms: true, privacy: true, risk: true, emotionalData: false },
};

class Outbox implements Mailer {
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
  /** Token do último link enviado para o endereço. */
  token(to: string, path: 'verificar' | 'redefinir') {
    const m = [...this.sent].reverse().find((x) => x.to === to && x.text.includes(`#/${path}?`));
    return m?.text.match(/token=([A-Za-z0-9_-]+)/)?.[1] ?? null;
  }
}

class MiniBilling implements PaymentProvider {
  readonly name = 'fake' as const;
  emails: Array<string | null> = [];
  async prices() {
    return [{ currency: 'BRL' as const, amountMinor: 4990, interval: 'month' as const }];
  }
  async createCustomer(_u: string, _n: string, email: string | null) {
    this.emails.push(email);
    return 'cus_1';
  }
  async createCheckout() {
    return 'https://pagamento.test/x';
  }
  async createPortal() {
    return 'https://portal.test/x';
  }
  async cancelNow() {}
  async parseWebhook(): Promise<BillingEvent> {
    throw new Error('não usado');
  }
}

let clock = Date.parse('2026-12-02T13:00:00Z');
let outbox: Outbox;
let billing: MiniBilling;
async function setup() {
  clock = Date.parse('2026-12-02T13:00:00Z');
  outbox = new Outbox();
  billing = new MiniBilling();
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-email'),
    saas: SAAS,
    mailer: outbox,
    billing: { provider: billing, publicUrl: 'https://app.test' },
    now: () => clock,
  });
}

function client() {
  let cookie = '';
  return {
    async req(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) {
      const res = await app!.inject({
        method,
        url,
        headers: { ...H, ...(cookie ? { cookie } : {}) },
        payload: payload ?? (method === 'GET' ? undefined : {}),
      });
      const set = res.headers['set-cookie'];
      const first = Array.isArray(set) ? set[0] : set;
      if (first) cookie = first.split(';')[0]!;
      return { status: res.statusCode, body: res.json() };
    },
  };
}
/** O envio não bloqueia a resposta: espera até `n` mensagens no total (Postgres real é mais lento). */
const sent = (n: number) => vi.waitFor(() => expect(outbox.sent.length).toBeGreaterThanOrEqual(n));
/** Garante que nada a mais foi enviado (dá tempo a um envio que viesse). */
const settle = () => new Promise((r) => setTimeout(r, 300));

describe('SMTP genérico', () => {
  it('entrega a mensagem a um servidor SMTP de verdade', async () => {
    const got: string[] = [];
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, _session, cb) {
        let raw = '';
        stream.on('data', (c: Buffer) => (raw += c.toString()));
        stream.on('end', () => {
          got.push(raw);
          cb();
        });
      },
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.server.address() as AddressInfo).port;
    try {
      const m = new SmtpMailer({
        url: `smtp://127.0.0.1:${port}`,
        from: 'YeStrading <nao-responda@exemplo.test>',
      });
      await m.send({ to: 'aluna@exemplo.test', subject: 'Teste de envio', text: 'Olá' });
      expect(got).toHaveLength(1);
      expect(got[0]).toMatch(/^Subject: Teste de envio/m);
      expect(got[0]).toMatch(/^To: aluna@exemplo\.test/m);
      expect(got[0]).toMatch(/nao-responda@exemplo\.test/);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('e-mail no SaaS', () => {
  it('cadastro exige e-mail válido e único', async () => {
    await setup();
    const c = client();
    const base = { ...SIGNUP, username: 'aluna' };
    expect((await c.req('POST', '/api/auth/register', base)).status).toBe(400);
    expect(
      (await c.req('POST', '/api/auth/register', { ...base, email: 'nao-e-email' })).status,
    ).toBe(400);
    const ok = await c.req('POST', '/api/auth/register', {
      ...base,
      email: ' Aluna@Exemplo.TEST ',
    });
    expect(ok.body.user).toMatchObject({ email: 'aluna@exemplo.test', emailVerified: false });
    const dup = await client().req('POST', '/api/auth/register', {
      ...base,
      username: 'outra',
      email: 'aluna@exemplo.test',
    });
    expect(dup).toMatchObject({ status: 409, body: { error: 'email_taken' } });
  });

  it('confirmação: link por e-mail, uso único; assinatura só com e-mail confirmado', async () => {
    await setup();
    const c = client();
    await c.req('POST', '/api/auth/register', { ...SIGNUP, username: 'aluna', email: 'a@x.test' });
    await sent(1);
    expect(outbox.sent[0]).toMatchObject({ to: 'a@x.test', subject: /Confirme/ });
    expect(outbox.sent[0]!.text).toContain('https://app.test/#/verificar?token=');
    expect((await c.req('GET', '/api/auth/me')).body).toMatchObject({ mail: true });

    const blocked = await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    expect(blocked).toMatchObject({ status: 409, body: { error: 'email_unverified' } });

    // reenviar invalida o link anterior
    const first = outbox.token('a@x.test', 'verificar')!;
    await c.req('POST', '/api/auth/resend-verification');
    await sent(2);
    const second = outbox.token('a@x.test', 'verificar')!;
    expect(second).not.toBe(first);
    expect((await client().req('POST', '/api/auth/verify', { token: first })).status).toBe(400);
    expect((await client().req('POST', '/api/auth/verify', { token: second })).status).toBe(200);
    expect((await client().req('POST', '/api/auth/verify', { token: second })).status).toBe(400);
    expect((await c.req('GET', '/api/auth/me')).body.user.emailVerified).toBe(true);

    expect((await c.req('POST', '/api/billing/checkout', { currency: 'BRL' })).status).toBe(200);
    expect(billing.emails).toEqual(['a@x.test']);
  });

  it('esqueci a senha: não revela contas, redefine, derruba sessões e vence em 1 h', async () => {
    await setup();
    const c = client();
    await c.req('POST', '/api/auth/register', { ...SIGNUP, username: 'aluna', email: 'a@x.test' });
    await sent(1);
    const anon = client();
    const n0 = outbox.sent.length;
    expect((await anon.req('POST', '/api/auth/forgot', { email: 'ninguem@x.test' })).body).toEqual({
      ok: true,
    });
    await settle();
    expect(outbox.sent.length).toBe(n0);

    expect((await anon.req('POST', '/api/auth/forgot', { email: 'A@X.test' })).body).toEqual({
      ok: true,
    });
    await sent(n0 + 1);
    const token = outbox.token('a@x.test', 'redefinir')!;
    expect(token).toBeTruthy();
    expect((await anon.req('POST', '/api/auth/reset', { token, password: 'curta' })).status).toBe(
      400,
    );
    expect(
      (await anon.req('POST', '/api/auth/reset', { token, password: 'senha-nova-456' })).status,
    ).toBe(200);
    // uso único; a sessão antiga caiu; só a senha nova entra; e-mail fica confirmado
    expect(
      (await anon.req('POST', '/api/auth/reset', { token, password: 'outra-senha-789' })).status,
    ).toBe(400);
    expect((await c.req('GET', '/api/accounts')).status).toBe(401);
    const login = (password: string) =>
      client().req('POST', '/api/auth/login', { username: 'aluna', password });
    expect((await login(SIGNUP.password)).status).toBe(401);
    const ok = await login('senha-nova-456');
    expect(ok.body.user.emailVerified).toBe(true);

    // link vencido
    const n1 = outbox.sent.length;
    await anon.req('POST', '/api/auth/forgot', { email: 'a@x.test' });
    await sent(n1 + 1);
    const late = outbox.token('a@x.test', 'redefinir')!;
    clock += 3600_000 + 1;
    expect(
      (await anon.req('POST', '/api/auth/reset', { token: late, password: 'senha-tarde-000' }))
        .status,
    ).toBe(400);
  });
});
