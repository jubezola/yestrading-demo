/**
 * Cobrança do plano Pro atrás de uma interface: o servidor não conhece o processador.
 * Hoje há o Stripe (cartão nos dois países, Pix no Brasil, MB WAY em Portugal, conforme o que
 * estiver ligado no painel) e um falso para os testes.
 */

export type BillingCurrency = 'BRL' | 'EUR';

/** Preço exibido na página Conta (lido do processador, nunca escrito no código). */
export interface PlanPrice {
  currency: BillingCurrency;
  /** Em unidades mínimas (centavos). */
  amountMinor: number;
  interval: 'month' | 'year';
}

/** Estado atual de uma assinatura, sempre lido do processador (não do corpo do evento). */
export interface SubscriptionSnapshot {
  customerId: string;
  subscriptionId: string;
  status: string;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
}

export type BillingEvent =
  | { id: string; type: 'subscription'; snapshot: SubscriptionSnapshot }
  | {
      id: string;
      type: 'risk';
      kind: 'dispute' | 'refund' | 'fraud_warning';
      customerId: string | null;
      objectId: string;
      amountMinor: number | null;
      currency: string | null;
    }
  /** Evento verificado, mas que esta integração não usa. */
  | { id: string; type: 'ignored'; stripeType: string };

export interface PaymentProvider {
  readonly name: 'stripe' | 'fake';
  prices(): Promise<PlanPrice[]>;
  /** Cria o cliente no processador (uma vez por usuário). */
  createCustomer(userId: string, name: string, email: string | null): Promise<string>;
  /** URL da página de pagamento hospedada pelo processador. */
  createCheckout(o: {
    customerId: string;
    currency: BillingCurrency;
    successUrl: string;
    cancelUrl: string;
  }): Promise<string>;
  /** URL do portal do cliente (trocar cartão, cancelar, notas fiscais). */
  createPortal(o: { customerId: string; returnUrl: string }): Promise<string>;
  /** Conta excluída: cancela já, para não haver nova cobrança. */
  cancelNow(subscriptionId: string): Promise<void>;
  /** Verifica a assinatura do webhook e normaliza o evento. Lança erro se for inválido. */
  parseWebhook(raw: Buffer, signature: string | undefined): Promise<BillingEvent>;
}

/** Status que dão acesso ao Pro (past_due: o processador ainda está tentando cobrar). */
export const PRO_STATUSES = new Set(['active', 'trialing', 'past_due']);
