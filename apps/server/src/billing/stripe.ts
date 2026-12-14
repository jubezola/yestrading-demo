import Stripe from 'stripe';
import type {
  BillingCurrency,
  BillingEvent,
  PaymentProvider,
  PlanPrice,
  SubscriptionSnapshot,
} from './provider';

export interface StripeConfig {
  /** Chave restrita (rk_) com o mínimo de permissões; ver docs/deploy.md. */
  apiKey: string;
  webhookSecret: string;
  /** Um Product "YeStrading Pro" com um Price por moeda. */
  priceIds: Partial<Record<BillingCurrency, string>>;
  /** Só com registro fiscal ativo no Stripe Tax (senão nada é calculado). */
  automaticTax: boolean;
  /** URL pública do app (volta do pagamento e do portal). */
  publicUrl: string;
  /** Só testes E2E: API do Stripe falsa local (ex.: http://127.0.0.1:4324). */
  apiBase?: string;
}

export function stripeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StripeConfig | null {
  const apiKey = env.STRIPE_API_KEY?.trim();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  const brl = env.STRIPE_PRICE_PRO_BRL?.trim();
  const eur = env.STRIPE_PRICE_PRO_EUR?.trim();
  const publicUrl = env.YES_PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (!apiKey || !webhookSecret || !publicUrl || (!brl && !eur)) return null;
  const apiBase = env.STRIPE_API_BASE?.trim();
  return {
    apiKey,
    webhookSecret,
    priceIds: { ...(brl ? { BRL: brl } : {}), ...(eur ? { EUR: eur } : {}) },
    automaticTax: env.STRIPE_AUTOMATIC_TAX === '1',
    publicUrl,
    ...(apiBase ? { apiBase } : {}),
  };
}

/** Rótulo das sessões de Checkout no painel do Stripe (sufixo fixo de 8 letras). */
const INTEGRATION_ID = 'yestrading-pro-checkout-qhzmvtka';

/** Eventos de risco que entram como alerta para revisão. */
const RISK = {
  'charge.dispute.created': 'dispute',
  'charge.refunded': 'refund',
  'radar.early_fraud_warning.created': 'fraud_warning',
} as const;

function fakeApi(base: string) {
  const u = new URL(base);
  return {
    host: u.hostname,
    port: Number(u.port),
    protocol: u.protocol.replace(':', '') as 'http' | 'https',
  };
}

const idOf = (x: string | { id: string } | null | undefined): string | null =>
  x == null ? null : typeof x === 'string' ? x : x.id;

export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const;
  private readonly stripe: Stripe;
  private priceCache: { at: number; prices: PlanPrice[] } | null = null;

  constructor(
    private readonly cfg: StripeConfig,
    client?: Stripe,
  ) {
    this.stripe = client ?? new Stripe(cfg.apiKey, cfg.apiBase ? fakeApi(cfg.apiBase) : {});
  }

  async prices(): Promise<PlanPrice[]> {
    if (this.priceCache && Date.now() - this.priceCache.at < 10 * 60_000)
      return this.priceCache.prices;
    const out: PlanPrice[] = [];
    for (const [currency, id] of Object.entries(this.cfg.priceIds) as Array<
      [BillingCurrency, string]
    >) {
      const p = await this.stripe.prices.retrieve(id);
      if (p.unit_amount === null || !p.recurring) continue;
      out.push({
        currency,
        amountMinor: p.unit_amount,
        interval: p.recurring.interval === 'year' ? 'year' : 'month',
      });
    }
    this.priceCache = { at: Date.now(), prices: out };
    return out;
  }

  async createCustomer(userId: string, name: string, email: string | null): Promise<string> {
    // o vínculo com o usuário fica no nosso banco (customerId → userId); o metadata é só apoio
    const c = await this.stripe.customers.create({
      name,
      ...(email ? { email } : {}),
      metadata: { yestrading_user: userId },
    });
    return c.id;
  }

  async createCheckout(o: {
    customerId: string;
    currency: BillingCurrency;
    successUrl: string;
    cancelUrl: string;
  }): Promise<string> {
    const price = this.cfg.priceIds[o.currency];
    if (!price) throw new Error(`Plano Pro sem preço em ${o.currency}.`);
    // sem payment_method_types: os meios de pagamento vêm do painel (cartão, Pix, MB WAY...)
    const s = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: o.customerId,
      line_items: [{ price, quantity: 1 }],
      success_url: o.successUrl,
      cancel_url: o.cancelUrl,
      integration_identifier: INTEGRATION_ID,
      ...(this.cfg.automaticTax
        ? { automatic_tax: { enabled: true }, customer_update: { address: 'auto' as const } }
        : {}),
    });
    if (!s.url) throw new Error('O Stripe não devolveu a URL do pagamento.');
    return s.url;
  }

  async createPortal(o: { customerId: string; returnUrl: string }): Promise<string> {
    const s = await this.stripe.billingPortal.sessions.create({
      customer: o.customerId,
      return_url: o.returnUrl,
    });
    return s.url;
  }

  async cancelNow(subscriptionId: string): Promise<void> {
    await this.stripe.subscriptions.cancel(subscriptionId);
  }

  private async snapshot(subscriptionId: string): Promise<SubscriptionSnapshot> {
    const s = await this.stripe.subscriptions.retrieve(subscriptionId);
    const ends = s.items.data.map((i) => i.current_period_end).filter((x) => x > 0);
    return {
      customerId: idOf(s.customer)!,
      subscriptionId: s.id,
      status: s.status,
      currentPeriodEnd: ends.length ? Math.max(...ends) * 1000 : null,
      cancelAtPeriodEnd: s.cancel_at_period_end,
    };
  }

  async parseWebhook(raw: Buffer, signature: string | undefined): Promise<BillingEvent> {
    if (!signature) throw new Error('webhook sem assinatura');
    const ev = await this.stripe.webhooks.constructEventAsync(
      raw,
      signature,
      this.cfg.webhookSecret,
    );
    // Assinatura: o estado vem sempre do Stripe (eventos podem chegar fora de ordem)
    switch (ev.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'customer.subscription.paused':
      case 'customer.subscription.resumed':
        return {
          id: ev.id,
          type: 'subscription',
          snapshot: await this.snapshot(ev.data.object.id),
        };
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const sub = idOf(ev.data.object.subscription);
        return sub
          ? { id: ev.id, type: 'subscription', snapshot: await this.snapshot(sub) }
          : { id: ev.id, type: 'ignored', stripeType: ev.type };
      }
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const sub = idOf(ev.data.object.parent?.subscription_details?.subscription);
        return sub
          ? { id: ev.id, type: 'subscription', snapshot: await this.snapshot(sub) }
          : { id: ev.id, type: 'ignored', stripeType: ev.type };
      }
      case 'charge.refunded': {
        const c = ev.data.object;
        return {
          id: ev.id,
          type: 'risk',
          kind: RISK[ev.type],
          customerId: idOf(c.customer),
          objectId: c.id,
          amountMinor: c.amount_refunded,
          currency: c.currency,
        };
      }
      case 'charge.dispute.created': {
        const d = ev.data.object;
        const charge = await this.stripe.charges.retrieve(idOf(d.charge)!);
        return {
          id: ev.id,
          type: 'risk',
          kind: RISK[ev.type],
          customerId: idOf(charge.customer),
          objectId: d.id,
          amountMinor: d.amount,
          currency: d.currency,
        };
      }
      case 'radar.early_fraud_warning.created': {
        const w = ev.data.object;
        const charge = await this.stripe.charges.retrieve(idOf(w.charge)!);
        return {
          id: ev.id,
          type: 'risk',
          kind: RISK[ev.type],
          customerId: idOf(charge.customer),
          objectId: w.id,
          amountMinor: charge.amount,
          currency: charge.currency,
        };
      }
      default:
        return { id: ev.id, type: 'ignored', stripeType: ev.type };
    }
  }
}
