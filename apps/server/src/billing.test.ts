import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import type { BillingEvent, PaymentProvider, PlanPrice } from './billing/provider';
import { StripeProvider } from './billing/stripe';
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
  llmQuota: 2,
  publicUrl: null,
  legal: { name: 'Empresa', taxId: '0', address: 'Rua', privacyEmail: 'p@x.test' },
};
const SIGNUP = {
  name: 'Aluna',
  password: 'senha-forte-123',
  role: 'aluno',
  consents: { terms: true, privacy: true, risk: true, emotionalData: false },
};

/** Processador falso: assinatura do webhook é a string "ok"; o corpo já é o evento normalizado. */
class FakeProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  customers = 0;
  canceled: string[] = [];
  async prices(): Promise<PlanPrice[]> {
    return [{ currency: 'BRL', amountMinor: 4990, interval: 'month' }];
  }
  async createCustomer() {
    return `cus_${++this.customers}`;
  }
  async createCheckout(o: { customerId: string }) {
    return `https://pagamento.test/${o.customerId}`;
  }
  async createPortal(o: { customerId: string }) {
    return `https://portal.test/${o.customerId}`;
  }
  async cancelNow(id: string) {
    this.canceled.push(id);
  }
  async parseWebhook(raw: Buffer, sig: string | undefined): Promise<BillingEvent> {
    if (sig !== 'ok') throw new Error('assinatura inválida');
    return JSON.parse(raw.toString()) as BillingEvent;
  }
}

let fake: FakeProvider;
async function setup() {
  fake = new FakeProvider();
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-billing'),
    saas: SAAS,
    billing: { provider: fake, publicUrl: 'https://app.test' },
    // um LLM "configurado" (não é chamado nestes testes): o status mostra o efeito do plano
    coach: {
      provider: 'openai_compat',
      model: 'modelo-teste',
      ollamaUrl: 'http://127.0.0.1:1',
      openaiUrl: 'http://127.0.0.1:1/v1',
      openaiKey: null,
      anthropicKey: null,
    },
  });
}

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
      return { status: res.statusCode, body: res.json() };
    },
  };
}

const webhook = (ev: unknown, sig = 'ok') =>
  app!.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    // sem cookie e sem o cabeçalho do cliente: vem do processador
    headers: { 'content-type': 'application/json', 'stripe-signature': sig },
    payload: JSON.stringify(ev),
  });

const active = (customerId: string, id = 'evt_1') => ({
  id,
  type: 'subscription',
  snapshot: {
    customerId,
    subscriptionId: 'sub_1',
    status: 'active',
    currentPeriodEnd: Date.now() + 30 * 86_400_000,
    cancelAtPeriodEnd: false,
  },
});

describe('plano Pro (cobrança)', () => {
  it('checkout, webhook assinado e idempotente, portal e status do plano', async () => {
    await setup();
    const c = client();
    expect(
      (
        await c.req('POST', '/api/auth/register', {
          ...SIGNUP,
          username: 'aluna',
          email: 'aluna@exemplo.test',
        })
      ).status,
    ).toBe(200);
    const b0 = await c.req('GET', '/api/billing');
    expect(b0.body).toMatchObject({
      enabled: true,
      plan: 'free',
      prices: [{ currency: 'BRL', amountMinor: 4990 }],
      llm: { quota: 2, used: 0 },
    });

    const co = await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    expect(co.body.url).toBe('https://pagamento.test/cus_1');
    // segundo checkout reaproveita o mesmo cliente
    await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    expect(fake.customers).toBe(1);

    expect((await webhook(active('cus_1'), 'falsa')).statusCode).toBe(400);
    expect((await webhook(active('cus_1'))).json()).toEqual({ received: true });
    expect((await webhook(active('cus_1'))).json()).toMatchObject({ duplicate: true });
    const b1 = await c.req('GET', '/api/billing');
    expect(b1.body).toMatchObject({ plan: 'pro', status: 'active', cancelAtPeriodEnd: false });
    expect((await c.req('POST', '/api/billing/checkout', { currency: 'BRL' })).body.error).toBe(
      'already_pro',
    );
    expect((await c.req('POST', '/api/billing/portal')).body.url).toBe('https://portal.test/cus_1');

    // cancelada: volta ao gratuito
    const canceled = active('cus_1', 'evt_2');
    canceled.snapshot.status = 'canceled';
    await webhook(canceled);
    expect((await c.req('GET', '/api/billing')).body.plan).toBe('free');
  });

  it('alertas de risco ficam registrados para revisão', async () => {
    await setup();
    const c = client();
    await c.req('POST', '/api/auth/register', {
      ...SIGNUP,
      username: 'aluna',
      email: 'aluna@exemplo.test',
    });
    await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    const r = await webhook({
      id: 'evt_d',
      type: 'risk',
      kind: 'dispute',
      customerId: 'cus_1',
      objectId: 'dp_1',
      amountMinor: 4990,
      currency: 'brl',
    });
    expect(r.statusCode).toBe(200);
    const store = app!.manager['store'];
    const rows = await store.db.select().from(store.t.billingEvents);
    expect(rows).toEqual([
      expect.objectContaining({ eventId: 'evt_d', type: 'risk.dispute', alert: true }),
    ]);
  });

  it('coach com IA externa: só no Pro, com consentimento e dentro da cota', async () => {
    await setup();
    const c = client();
    const reg = await c.req('POST', '/api/auth/register', {
      ...SIGNUP,
      username: 'aluna',
      email: 'aluna@exemplo.test',
    });
    const userId = reg.body.user.id as string;
    const status = async () => (await c.req('GET', '/api/coach/status')).body;
    expect(await status()).toMatchObject({
      active: 'rules',
      message: expect.stringMatching(/Pro/),
    });

    await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    await webhook(active('cus_1'));
    expect(await status()).toMatchObject({
      active: 'rules',
      message: expect.stringMatching(/autorize/),
    });

    await c.req('PUT', '/api/privacy/consents', { kind: 'llm_external', granted: true });
    expect(await status()).toMatchObject({ active: 'openai_compat', model: 'modelo-teste' });

    const store = app!.manager['store'];
    const month = new Date().toISOString().slice(0, 7);
    await store.addLlmUsage(userId, month, { inputTokens: 100, outputTokens: 20 });
    await store.addLlmUsage(userId, month, { inputTokens: 100, outputTokens: 20 });
    expect(await status()).toMatchObject({
      active: 'rules',
      message: expect.stringMatching(/Cota/),
    });
    expect((await c.req('GET', '/api/billing')).body.llm).toEqual({ quota: 2, used: 2 });
  });

  it('excluir a conta cancela a assinatura no processador antes de apagar', async () => {
    await setup();
    const c = client();
    await c.req('POST', '/api/auth/register', {
      ...SIGNUP,
      username: 'aluna',
      email: 'aluna@exemplo.test',
    });
    await c.req('POST', '/api/billing/checkout', { currency: 'BRL' });
    await webhook(active('cus_1'));
    const del = await c.req('DELETE', '/api/account', {
      password: SIGNUP.password,
      confirm: 'EXCLUIR',
    });
    expect(del.status).toBe(200);
    expect(fake.canceled).toEqual(['sub_1']);
    const store = app!.manager['store'];
    expect(await store.db.select().from(store.t.subscriptions)).toEqual([]);
  });
});

describe('adaptador do Stripe', () => {
  const secret = 'whsec_teste';
  function provider() {
    const stripe = new Stripe('sk_test_fake');
    const calls: Record<string, unknown[]> = {};
    const stub = (obj: object, name: string, fn: (...a: never[]) => unknown) => {
      (obj as Record<string, unknown>)[name] = async (...a: never[]) => {
        (calls[name] ??= []).push(a[0]);
        return fn(...a);
      };
    };
    stub(stripe.subscriptions, 'retrieve', () => ({
      id: 'sub_9',
      customer: 'cus_9',
      status: 'active',
      cancel_at_period_end: false,
      items: { data: [{ current_period_end: 1_800_000_000 }] },
    }));
    stub(stripe.checkout.sessions, 'create', () => ({ url: 'https://checkout.stripe.com/x' }));
    const p = new StripeProvider(
      {
        apiKey: 'sk_test_fake',
        webhookSecret: secret,
        priceIds: { BRL: 'price_brl' },
        automaticTax: false,
        publicUrl: 'https://app.test',
      },
      stripe,
    );
    return { p, stripe, calls };
  }
  const signed = (stripe: Stripe, ev: object) => {
    const payload = JSON.stringify(ev);
    return {
      raw: Buffer.from(payload),
      sig: stripe.webhooks.generateTestHeaderString({ payload, secret }),
    };
  };

  it('verifica a assinatura e lê o estado da assinatura no Stripe', async () => {
    const { p, stripe, calls } = provider();
    const ev = {
      id: 'evt_s',
      object: 'event',
      type: 'customer.subscription.updated',
      // corpo do evento desatualizado: o estado vem do retrieve
      data: { object: { id: 'sub_9', object: 'subscription', status: 'incomplete' } },
    };
    const { raw, sig } = signed(stripe, ev);
    expect(await p.parseWebhook(raw, sig)).toEqual({
      id: 'evt_s',
      type: 'subscription',
      snapshot: {
        customerId: 'cus_9',
        subscriptionId: 'sub_9',
        status: 'active',
        currentPeriodEnd: 1_800_000_000_000,
        cancelAtPeriodEnd: false,
      },
    });
    expect(calls.retrieve).toEqual(['sub_9']);
    await expect(p.parseWebhook(raw, 't=1,v1=errada')).rejects.toThrow();
    await expect(p.parseWebhook(raw, undefined)).rejects.toThrow();
    const other = signed(stripe, {
      id: 'evt_o',
      object: 'event',
      type: 'customer.created',
      data: { object: {} },
    });
    expect(await p.parseWebhook(other.raw, other.sig)).toMatchObject({ type: 'ignored' });
  });

  it('checkout de assinatura sem payment_method_types (meios de pagamento do painel)', async () => {
    const { p, calls } = provider();
    const url = await p.createCheckout({
      customerId: 'cus_9',
      currency: 'BRL',
      successUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/no',
    });
    expect(url).toBe('https://checkout.stripe.com/x');
    const params = calls.create![0] as Record<string, unknown>;
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_9',
      line_items: [{ price: 'price_brl', quantity: 1 }],
    });
    expect(params).not.toHaveProperty('payment_method_types');
    expect(params).not.toHaveProperty('automatic_tax');
    expect(String(params.integration_identifier)).toMatch(/-[a-z]{8}$/);
    await expect(
      p.createCheckout({ customerId: 'c', currency: 'EUR', successUrl: '', cancelUrl: '' }),
    ).rejects.toThrow(/EUR/);
  });
});
