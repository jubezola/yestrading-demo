import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Light } from '@yestrading/coach';
import { fetchReadiness } from '../lib/api';
import { useAccounts } from '../lib/journal';
import { getLocale } from '../lib/i18n';

const LIGHT: Record<Light, { label: string; color: string }> = {
  vermelho: { label: 'Vermelho', color: 'var(--color-down)' },
  amarelo: { label: 'Amarelo', color: 'var(--color-warn)' },
  verde: { label: 'Verde', color: 'var(--color-up)' },
};

export function ReadinessPage() {
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState('');
  const q = useQuery({
    queryKey: ['readiness', accountId],
    queryFn: () => fetchReadiness(accountId || undefined),
    refetchInterval: 30_000,
  });
  const d = q.data;
  return (
    <main className="mx-auto max-w-[1100px] space-y-3 px-4 py-4 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Prontidão</h2>
          <p className="max-w-[75ch] text-sm text-muted">
            O semáforo compara os seus números no simulador com o mínimo que o guia exige antes de
            uma conta real micro. Ele nunca promete resultado.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Conta</span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            <option value="">Do último trade</option>
            {accounts.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.currency}
              </option>
            ))}
          </select>
        </label>
      </div>

      {q.isPending ? (
        <p className="text-sm text-muted">Calculando…</p>
      ) : q.isError || !d ? (
        <p className="text-sm text-down">
          Não foi possível calcular a prontidão. Confira se o servidor está rodando.
        </p>
      ) : (
        <>
          {d.wellbeing.pauseUntil && (
            <section
              role="alert"
              className="rounded border border-down/60 bg-panel px-3 py-3 text-sm"
            >
              <p className="font-medium text-down">
                Pausa obrigatória até{' '}
                {new Date(d.wellbeing.pauseUntil).toLocaleTimeString(getLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
              <p>{d.wellbeing.message}</p>
            </section>
          )}

          <section
            className="flex flex-wrap items-center gap-4 rounded border border-line bg-panel px-4 py-4"
            aria-label="Semáforo"
          >
            <div className="flex flex-col gap-1.5 rounded bg-bg p-2" aria-hidden="true">
              {(['vermelho', 'amarelo', 'verde'] as const).map((l) => (
                <span
                  key={l}
                  className="block h-6 w-6 rounded-full"
                  style={{
                    background: LIGHT[l].color,
                    opacity: d.readiness.light === l ? 1 : 0.15,
                  }}
                />
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted">Semáforo</p>
              <p
                className="text-2xl font-semibold"
                style={{ color: LIGHT[d.readiness.light].color }}
              >
                {LIGHT[d.readiness.light].label}
              </p>
              <p className="text-sm">{d.readiness.headline}</p>
            </div>
          </section>

          <div className="grid gap-3 md:grid-cols-2">
            <section
              className="rounded border border-line bg-panel px-3 py-3 text-sm"
              aria-labelledby="crit-h"
            >
              <h3 id="crit-h" className="mb-2 font-semibold">
                Critérios para o verde
              </h3>
              <ul className="space-y-2">
                {d.readiness.criteria.map((c) => (
                  <li key={c.id}>
                    <span className={c.ok ? 'text-up' : 'text-down'}>{c.ok ? '✓' : '✗'}</span>{' '}
                    {c.label}
                    <span className="block pl-4 text-xs tabular-nums text-muted">{c.value}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section
              className="rounded border border-line bg-panel px-3 py-3 text-sm"
              aria-labelledby="stop-h"
            >
              <h3 id="stop-h" className="mb-2 font-semibold">
                Critérios de parada
              </h3>
              <ul className="space-y-2">
                {d.readiness.stops.map((s) => (
                  <li key={s.id}>
                    <span className={s.ok ? 'text-down' : 'text-muted'}>
                      {s.ok ? '● acionado' : '○'}
                    </span>{' '}
                    {s.label}
                    <span className="block pl-4 text-xs tabular-nums text-muted">{s.value}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section
            className="space-y-2 rounded border border-line bg-panel px-3 py-3 text-sm"
            aria-labelledby="guide-h"
          >
            <h3 id="guide-h" className="font-semibold">
              Mesmo com o verde
            </h3>
            <ul className="list-inside list-disc space-y-1">
              {d.readiness.guidance.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </section>

          <section
            className="space-y-1 rounded border border-line bg-panel px-3 py-3 text-sm"
            aria-labelledby="wb-h"
          >
            <h3 id="wb-h" className="font-semibold">
              Bem-estar
            </h3>
            <p className="text-muted">
              Tempo de tela desde a última pausa:{' '}
              <span className="tabular-nums text-text">{d.wellbeing.activeMinutes} min</span>.
              Depois de 2 h seguidas, vingança em cadeia ou aumento de tamanho após perdas, a
              corretora impõe uma pausa.
            </p>
            <p>{d.help}</p>
            <p className="text-xs text-muted">
              Apoio do coach: {d.support.level}. {d.support.reason}
            </p>
          </section>
        </>
      )}
    </main>
  );
}
