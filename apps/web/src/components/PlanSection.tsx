import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getLocale } from '../lib/i18n';
import { hashParam } from '../lib/router';
import { getJson } from '../lib/api';

interface BillingInfo {
  enabled: boolean;
  prices: Array<{ currency: 'BRL' | 'EUR'; amountMinor: number; interval: 'month' | 'year' }>;
  plan: 'free' | 'pro';
  status: string | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  llm: { quota: number; used: number } | null;
}

const H = { 'content-type': 'application/json', 'x-yes-client': '1' };

async function go(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
  if (!res.ok || !data.url) throw new Error(data.message ?? `Erro ${res.status}`);
  // página hospedada pelo processador de pagamento
  location.href = data.url;
}

/** Plano gratuito x Pro (SaaS com cobrança configurada). */
export function PlanSection() {
  const q = useQuery({
    queryKey: ['billing'],
    queryFn: () => getJson<BillingInfo>('/api/billing'),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const returned = hashParam('pro') === 'ok';

  // voltou do pagamento: o webhook pode levar alguns segundos para ativar o plano
  useEffect(() => {
    if (!returned || q.data?.plan === 'pro') return;
    const t = setInterval(() => void q.refetch(), 3000);
    return () => clearInterval(t);
  }, [returned, q]);

  const b = q.data;
  if (!b?.enabled) return null;
  const locale = getLocale();
  const preferred = locale === 'pt-PT' ? 'EUR' : 'BRL';
  const price = b.prices.find((p) => p.currency === preferred) ?? b.prices[0];
  const fmt = (p: NonNullable<typeof price>) =>
    `${(p.amountMinor / 100).toLocaleString(locale, { style: 'currency', currency: p.currency })} por ${p.interval === 'year' ? 'ano' : 'mês'}`;
  const date = (ms: number) => new Date(ms).toLocaleDateString(locale);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha.');
      setBusy(false);
    }
  }

  return (
    <section className="rounded border border-line bg-panel" aria-label="Plano">
      <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">Plano</h3>
      <div className="space-y-2 px-3 py-3 text-sm">
        {b.plan === 'pro' ? (
          <>
            <p>
              <strong>Pro</strong>
              {b.status === 'past_due' &&
                ' (pagamento pendente: o processador está tentando cobrar)'}
              {b.currentPeriodEnd &&
                (b.cancelAtPeriodEnd
                  ? `. Cancelado: o acesso vai até ${date(b.currentPeriodEnd)}.`
                  : `. Renova em ${date(b.currentPeriodEnd)}.`)}
            </p>
            {b.llm && (
              <p className="text-muted">
                Coach com IA externa: {b.llm.used} de {b.llm.quota} perguntas neste mês.
              </p>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => go('/api/billing/portal', {}))}
              className="rounded border border-line px-3 py-1.5 hover:bg-raised disabled:opacity-40"
            >
              Gerenciar assinatura
            </button>
          </>
        ) : (
          <>
            <p>
              <strong>Gratuito</strong>: simulador, diário, métricas, treino e coach por regras.
            </p>
            <p className="text-muted">
              Pro: coach com IA externa (até {b.llm?.quota ?? '—'} perguntas por mês), usando os
              números do motor. Cancelamento a qualquer momento no portal do cliente.
            </p>
            {returned && (
              <p role="status">
                Pagamento enviado. O plano é ativado assim que o processador confirmar.
              </p>
            )}
            {price ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(() => go('/api/billing/checkout', { currency: price.currency }))
                }
                className="rounded bg-brand px-3 py-1.5 font-semibold text-bg disabled:opacity-40"
              >
                Assinar o Pro ({fmt(price)})
              </button>
            ) : (
              <p className="text-muted">Preço indisponível no momento.</p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-down">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
