import { useMemo, useState } from 'react';
import { VIOLATION_LABELS, VIOLATIONS, type Currency } from '@yestrading/shared';
import { MIN_SAMPLE, computeMetrics, type Group, type Metrics } from '@yestrading/coach';
import { Heatmap, Histogram, LineChart, Scatter } from '../components/charts';
import { money, num, pct, rMultiple, toneClass } from '../lib/format';
import { useAccounts, useJournal } from '../lib/journal';

function Tile({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: string;
}) {
  return (
    <div className="rounded border border-line bg-panel px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={`text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value}</p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}

function GroupTable({
  title,
  groups,
  currency,
}: {
  title: string;
  groups: Group[];
  currency: Currency;
}) {
  if (!groups.length) return null;
  return (
    <section className="rounded border border-line bg-panel">
      <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="px-3 py-1 text-left font-normal">
              Grupo
            </th>
            <th scope="col" className="px-3 text-right font-normal">
              Trades
            </th>
            <th scope="col" className="px-3 text-right font-normal">
              Acerto
            </th>
            <th scope="col" className="px-3 text-right font-normal">
              Expectativa
            </th>
            <th scope="col" className="px-3 text-right font-normal">
              Líquido
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key} className="border-t border-line/60">
              <th scope="row" className="px-3 py-1 text-left font-normal">
                {g.label}
              </th>
              <td className="px-3 text-right">{g.n}</td>
              <td className="px-3 text-right">{pct(g.winRate, 0)}</td>
              <td className={`px-3 text-right ${toneClass(g.expectancyR)}`}>
                {Number.isNaN(g.expectancyR) ? '—' : rMultiple(g.expectancyR)}
              </td>
              <td className={`px-3 text-right ${toneClass(g.netMinor)}`}>
                {money(g.netMinor, currency, true)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Significance({ m }: { m: Metrics }) {
  const s = m.significance;
  const text =
    s.label === 'insufficient'
      ? m.nWithR < MIN_SAMPLE
        ? `Ainda não dá para saber: são precisos pelo menos ${MIN_SAMPLE} trades com stop (agora ${m.nWithR}).`
        : 'Ainda não dá para saber se existe vantagem.'
      : s.label === 'positive'
        ? 'Há sinal estatístico de expectativa positiva (t ≥ 2) nesta amostra.'
        : 'Há sinal estatístico de expectativa negativa (t ≤ −2): o processo atual perde dinheiro.';
  return (
    <section
      className={`rounded border px-4 py-3 ${s.label === 'negative' ? 'border-down/60' : s.label === 'positive' ? 'border-up/60' : 'border-line'} bg-panel`}
    >
      <h3 className="text-sm font-semibold">{text}</h3>
      <p className="mt-1 text-sm text-muted">
        {m.nWithR} trades com stop; t = {Number.isFinite(s.t) ? num(s.t) : '—'} (média ÷ desvio ×
        √n).
        {Number.isFinite(s.tradesNeeded) && s.label === 'insufficient' && m.expectancyR > 0 && (
          <>
            {' '}
            Com esta expectativa e este desvio, seriam precisos uns {s.tradesNeeded} trades para t ≈
            2.
          </>
        )}{' '}
        Mesmo com t ≥ 2, resultado em simulador não garante resultado real.
      </p>
    </section>
  );
}

export function MetricsPage() {
  const accounts = useAccounts();
  const [chosen, setChosen] = useState('');
  const all = useJournal();
  // conta padrão: a que tem mais trades no diário
  const fallback = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of all.data ?? []) counts.set(r.accountId, (counts.get(r.accountId) ?? 0) + 1);
    return (
      [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? accounts.data?.[0]?.id ?? ''
    );
  }, [all.data, accounts.data]);
  const accountId = chosen || fallback;
  const account = accounts.data?.find((a) => a.id === accountId);
  const records = useMemo(
    () => (all.data ?? []).filter((r) => r.accountId === accountId),
    [all.data, accountId],
  );
  const currency: Currency = account?.currency ?? records[0]?.accountCurrency ?? 'BRL';
  const m = useMemo(
    () =>
      records.length
        ? computeMetrics(records, { startingEquityMinor: account?.initialMinor ?? 0 })
        : null,
    [records, account],
  );

  return (
    <main className="mx-auto max-w-[1400px] space-y-4 px-4 py-4 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Métricas</h2>
          <p className="text-sm text-muted">
            Calculadas a partir do diário, em R e na moeda da conta. Custos já descontados.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Conta</span>
          <select
            value={accountId}
            onChange={(e) => setChosen(e.target.value)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            {accounts.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.currency}
              </option>
            ))}
          </select>
        </label>
      </div>
      {all.isPending ? (
        <p className="text-sm text-muted">Calculando…</p>
      ) : all.isError ? (
        <p className="text-sm text-down">Não foi possível carregar o diário.</p>
      ) : !m ? (
        <p className="rounded border border-line bg-panel px-4 py-6 text-sm text-muted">
          Nenhum trade nesta conta ainda. As métricas aparecem depois do primeiro trade fechado em{' '}
          <a href="#/operar" className="text-brand underline">
            Operar
          </a>
          .
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <Tile
              label="Trades"
              value={String(m.n)}
              note={`${m.wins} ganhos, ${m.losses} perdas`}
            />
            <Tile label="Taxa de acerto" value={pct(m.winRate, 0)} />
            <Tile
              label="Expectativa"
              value={Number.isNaN(m.expectancyR) ? '—' : rMultiple(m.expectancyR)}
              tone={toneClass(m.expectancyR)}
              note={
                m.ci95
                  ? `IC95%: ${rMultiple(m.ci95[0])} a ${rMultiple(m.ci95[1])}`
                  : 'IC95% com 2+ trades'
              }
            />
            <Tile
              label="Profit factor"
              value={
                Number.isFinite(m.profitFactor)
                  ? num(m.profitFactor)
                  : m.profitFactor === Infinity
                    ? '∞'
                    : '—'
              }
            />
            <Tile
              label="Resultado líquido"
              value={money(m.totalNetMinor, currency, true)}
              tone={toneClass(m.totalNetMinor)}
              note={`${money(m.expectancyMinor, currency, true)} por trade`}
            />
            <Tile
              label="Drawdown máximo"
              value={`${num(m.maxDrawdownR)}R`}
              note={pct(m.maxDrawdownPct)}
            />
            <Tile label="Maior sequência de perdas" value={String(m.longestLosingStreak)} />
            <Tile
              label="Custos"
              value={Number.isNaN(m.costsPctOfGross) ? '—' : pct(m.costsPctOfGross)}
              note={`do bruto; ${money(m.avgCostMinor, currency)} por trade`}
            />
          </div>
          <Significance m={m} />
          <div className="grid gap-3 lg:grid-cols-2">
            <LineChart
              title="Curva de capital"
              desc="Patrimônio da conta depois de cada trade."
              points={m.equityCurve.map((p) => ({ x: p.i, y: p.equityMinor }))}
              fmtY={(v) => money(v, currency).replace(/,\d+$/, '')}
              fmtTip={(p) => `Depois do trade ${p.x}: ${money(p.y, currency)}`}
              xLabel="Trades"
            />
            <Histogram
              title="Distribuição dos resultados em R"
              desc="Quantos trades caíram em cada faixa de 0,5R."
              bins={m.rHistogram}
            />
            <Scatter
              title="MAE × MFE (para calibrar stop e alvo)"
              desc="Cada ponto é um trade: quanto andou contra (MAE) e a favor (MFE), em R. Círculos são ganhos; quadrados, perdas."
              points={m.maeMfe.map((p) => ({ id: p.tradeId, x: p.maeR, y: p.mfeR, r: p.r }))}
            />
            <section className="rounded border border-line bg-panel p-3">
              <h3 className="mb-2 text-sm font-semibold">Mapa de calor por horário</h3>
              <Heatmap cells={m.heatmap} />
            </section>
          </div>
          <section className="rounded border border-line bg-panel px-4 py-3">
            <h3 className="text-sm font-semibold">Custo da indisciplina</h3>
            {m.discipline.violating.n === 0 ? (
              <p className="mt-1 text-sm">
                Todos os {m.discipline.adherent.n} trades seguiram o plano.
              </p>
            ) : m.discipline.adherent.n === 0 ? (
              <p className="mt-1 text-sm">
                Nenhum trade seguiu o plano ainda: {m.discipline.violating.n} trades fora do plano
                somaram {money(m.discipline.violating.netMinor, currency, true)}.
              </p>
            ) : (
              <p className="mt-1 text-sm">
                Seguindo o plano: {m.discipline.adherent.n} trades,{' '}
                {rMultiple(m.discipline.adherent.expectancyR)} por trade,{' '}
                {money(m.discipline.adherent.netMinor, currency, true)}. Fora do plano:{' '}
                {m.discipline.violating.n} trades, {rMultiple(m.discipline.violating.expectancyR)}{' '}
                por trade, {money(m.discipline.violating.netMinor, currency, true)}.
              </p>
            )}
            {m.discipline.violating.n > 0 && (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {VIOLATIONS.filter((v) => m.violationCounts[v] > 0).map((v) => (
                  <li key={v}>
                    {VIOLATION_LABELS[v]}: {m.violationCounts[v]}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="grid gap-3 lg:grid-cols-2">
            <GroupTable title="Por setup" groups={m.bySetup} currency={currency} />
            <GroupTable title="Por estado emocional" groups={m.byEmotion} currency={currency} />
            <GroupTable title="Por hora (bolsa)" groups={m.byHour} currency={currency} />
            <GroupTable title="Por dia da semana" groups={m.byWeekday} currency={currency} />
            <GroupTable title="Por instrumento" groups={m.bySymbol} currency={currency} />
            <GroupTable title="Por duração" groups={m.byDuration} currency={currency} />
          </div>
        </>
      )}
    </main>
  );
}
