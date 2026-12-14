import { useQuery } from '@tanstack/react-query';
import type { Currency } from '@yestrading/shared';
import { fetchCoachTrade } from '../lib/api';
import { journalLink } from '../lib/router';
import { money, num, rMultiple, toneClass } from '../lib/format';

/** Texto do coach com os ids de trade (T3) virando link para o diário. */
export function LinkedText({
  text,
  refs,
}: {
  text: string;
  refs: ReadonlyArray<{ tradeId: string; journalId: string }>;
}) {
  const parts = text.split(/\b(T\d{1,6})\b/);
  return (
    <span className="whitespace-pre-wrap">
      {parts.map((p, i) => {
        const ref = i % 2 === 1 ? refs.find((r) => r.tradeId === p) : undefined;
        return ref ? (
          <a
            key={i}
            href={journalLink(ref.journalId)}
            className="text-brand underline underline-offset-2"
          >
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        );
      })}
    </span>
  );
}

const REASON: Record<string, string> = {
  stop: 'stop',
  alvo: 'alvo',
  trailing: 'trailing',
  horário: 'horário',
  zeragem: 'zeragem',
};

/** Análise pós-trade automática (regras do coach) no detalhe do diário. */
export function CoachAnalysis({ id, currency }: { id: string; currency: Currency }) {
  const q = useQuery({ queryKey: ['coach-trade', id], queryFn: () => fetchCoachTrade(id) });
  if (q.isPending) return <p className="text-xs text-muted">Coach analisando o trade…</p>;
  if (q.isError)
    return <p className="text-xs text-down">Análise do coach indisponível: {q.error.message}</p>;
  const a = q.data;
  const cfs = a.counterfactuals.filter((c) => c.applicable);
  return (
    <section
      aria-labelledby={`coach-${id}`}
      className="space-y-2 border-t border-line pt-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={`coach-${id}`} className="font-medium">
          Análise do coach
        </h4>
        <a href="#/coach" className="text-xs text-brand underline underline-offset-2">
          Perguntar ao coach
        </a>
      </div>
      {a.entryContext && (
        <p className="text-xs text-muted">
          Na entrada ({a.entryContext.time}, {a.entryContext.timeBucket}): 1 min em{' '}
          {a.entryContext.trend}, 5 min em {a.entryContext.higherTfTrend},{' '}
          {a.entryContext.aboveVwap ? 'acima' : 'abaixo'} da VWAP
          {a.entryContext.vwapDistAtr !== null &&
            ` (${num(Math.abs(a.entryContext.vwapDistAtr))} ATR)`}
          {a.entryContext.relVolume !== null &&
            `, volume relativo ${num(a.entryContext.relVolume)}`}
          .
          {a.exitEfficiency !== null && (
            <>
              {' '}
              Eficiência da saída:{' '}
              <strong className="text-text">{num(a.exitEfficiency * 100, 0)}%</strong> do movimento
              a favor.
            </>
          )}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <h5 className="text-xs text-muted">Deu certo</h5>
          {a.good.length ? (
            <ul className="space-y-0.5 text-xs">
              {a.good.map((g) => (
                <li key={g} className="text-up">
                  ✓ <span className="text-text">{g}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Nada a destacar.</p>
          )}
        </div>
        <div>
          <h5 className="text-xs text-muted">A melhorar</h5>
          {a.findings.length ? (
            <ul className="space-y-1 text-xs">
              {a.findings.map((f, i) => (
                <li key={`${f.detector}-${i}`}>
                  <span className={f.severity === 'alta' ? 'text-down' : 'text-warn'}>
                    ✗ {f.label}
                  </span>
                  <span className="text-muted"> · {f.detail}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Nenhum erro detectado.</p>
          )}
        </div>
      </div>
      {cfs.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <caption className="pb-1 text-left text-muted">
              E se… (mesma entrada, caminho real do preço, mesmos custos)
            </caption>
            <thead className="text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-1 text-left font-normal">
                  Regra
                </th>
                <th scope="col" className="text-left font-normal">
                  Saída
                </th>
                <th scope="col" className="text-right font-normal">
                  Resultado
                </th>
                <th scope="col" className="text-right font-normal">
                  Contra o real
                </th>
              </tr>
            </thead>
            <tbody>
              {cfs.map((c) => (
                <tr key={c.rule.kind} className="border-b border-line/50">
                  <td className="py-1 pr-2">{c.label}</td>
                  <td className="pr-2">
                    {c.exitTime} ({REASON[c.exitReason ?? ''] ?? '—'})
                  </td>
                  <td className={`text-right ${toneClass(c.netAccountMinor ?? 0)}`}>
                    {c.r !== null ? rMultiple(c.r) : money(c.netAccountMinor ?? 0, currency, true)}
                  </td>
                  <td className={`text-right ${toneClass(c.deltaAccountMinor ?? 0)}`}>
                    {money(c.deltaAccountMinor ?? 0, currency, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
