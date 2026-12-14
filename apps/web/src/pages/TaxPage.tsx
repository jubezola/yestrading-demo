import { useMemo, useState } from 'react';
import {
  DEFAULT_FX,
  VENUES,
  zonedDate,
  type JournalRecord,
  type VenueId,
} from '@yestrading/shared';
import {
  BR_DEFAULTS,
  PT_DEFAULTS,
  TAX_DISCLAIMER,
  brDayTradeByMonth,
  ptYear,
  type TaxTrade,
} from '@yestrading/coach';
import { money } from '../lib/format';
import { useJournal } from '../lib/journal';
import { getLocale } from '../lib/i18n';

const B3: VenueId[] = ['B3_STOCKS', 'B3_WIN', 'B3_WDO'];

function toTax(r: JournalRecord, netMinor: number): TaxTrade {
  const tz = VENUES[r.venueId as VenueId]?.timeZone ?? 'Europe/Lisbon';
  return { closeAt: r.closeAt, date: zonedDate(r.closeAt, tz), netMinor };
}

function monthLabel(m: string) {
  const [y, mo] = m.split('-');
  return new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(getLocale(), {
    month: 'long',
    year: 'numeric',
  });
}

export function TaxPage() {
  const journal = useJournal();
  const years = useMemo(
    () =>
      [...new Set((journal.data ?? []).map((r) => new Date(r.closeAt).getUTCFullYear().toString()))]
        .sort()
        .reverse(),
    [journal.data],
  );
  const [year, setYear] = useState('');
  const [otherIncome, setOtherIncome] = useState(30_000);
  const [marginal, setMarginal] = useState(PT_DEFAULTS.marginalRate * 100);
  const y = year || years[0] || String(new Date().getFullYear());

  // Brasil: só day trade em instrumentos da B3, em contas BRL
  const brTrades = useMemo(
    () =>
      (journal.data ?? [])
        .filter((r) => B3.includes(r.venueId as VenueId) && r.accountCurrency === 'BRL')
        .map((r) => toTax(r, r.netAccountMinor)),
    [journal.data],
  );
  const brMonths = useMemo(
    () =>
      brDayTradeByMonth(
        brTrades.filter((t) => t.date.startsWith(y)),
        BR_DEFAULTS,
      ),
    [brTrades, y],
  );

  // Portugal: saldo de todos os trades convertido para euros (câmbio médio fictício do simulador)
  const ptTrades = useMemo(
    () =>
      (journal.data ?? []).map((r) => {
        const eur =
          r.accountCurrency === 'EUR'
            ? r.netAccountMinor
            : Math.round(
                r.netAccountMinor *
                  (DEFAULT_FX.valueInBrl[r.accountCurrency] / DEFAULT_FX.valueInBrl.EUR),
              );
        return toTax(r, eur);
      }),
    [journal.data],
  );
  const pt = ptYear(ptTrades, y, Math.round(otherIncome * 100), {
    ...PT_DEFAULTS,
    marginalRate: marginal / 100,
  });

  return (
    <main className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Simulador fiscal</h2>
          <p className="text-sm text-warn">{TAX_DISCLAIMER}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Ano</span>
          <select
            value={y}
            onChange={(e) => setYear(e.target.value)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            {(years.length ? years : [y]).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>

      <section className="rounded border border-line bg-panel">
        <header className="border-b border-line px-4 py-2.5">
          <h3 className="font-semibold">Brasil: day trade</h3>
          <p className="text-xs text-muted">
            20% sobre o resultado líquido do mês, menos o IRRF de 1% retido nos dias positivos.
            Prejuízo de day trade só compensa lucro de day trade. DARF código 6015 até o último dia
            útil do mês seguinte; abaixo de R$10 acumula. Considera trades em WINSIM, WDOSIM e
            BRSIM3 nas contas em reais.
          </p>
        </header>
        {brMonths.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">Sem trades de B3 em conta BRL neste ano.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  {[
                    'Mês',
                    'Resultado',
                    'Prejuízo a compensar',
                    'Base',
                    'IR 20%',
                    'IRRF 1%',
                    'Devido',
                    'DARF 6015',
                  ].map((h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={`px-3 py-1.5 font-normal ${i ? 'text-right' : 'text-left'}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {brMonths.map((m) => (
                  <tr key={m.month} className="border-t border-line/60">
                    <th scope="row" className="px-3 py-1.5 text-left font-normal capitalize">
                      {monthLabel(m.month)}
                    </th>
                    <td className="px-3 text-right">{money(m.resultMinor, 'BRL', true)}</td>
                    <td className="px-3 text-right">{money(m.carriedLossInMinor, 'BRL')}</td>
                    <td className="px-3 text-right">{money(m.taxableMinor, 'BRL')}</td>
                    <td className="px-3 text-right">{money(m.grossTaxMinor, 'BRL')}</td>
                    <td className="px-3 text-right">{money(m.irrfMinor, 'BRL')}</td>
                    <td className="px-3 text-right">{money(m.taxDueMinor, 'BRL')}</td>
                    <td className="px-3 text-right font-semibold">
                      {m.darfMinor
                        ? money(m.darfMinor, 'BRL')
                        : m.darfCarryMinor
                          ? `acumula ${money(m.darfCarryMinor, 'BRL')}`
                          : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded border border-line bg-panel">
        <header className="border-b border-line px-4 py-2.5">
          <h3 className="font-semibold">Portugal: mais-valias</h3>
          <p className="text-xs text-muted">
            Saldo anual tributado a 28% (taxa autónoma) ou por englobamento. Ganhos de menos de 365
            dias têm englobamento obrigatório se o rendimento atingir o último escalão (€86.634 para
            os rendimentos de 2026). Todos os trades entram, convertidos para euros pelo câmbio
            fictício do simulador.
          </p>
        </header>
        <div className="grid gap-4 px-4 py-3 md:grid-cols-2">
          <div className="space-y-2 text-sm">
            <label className="flex items-center justify-between gap-3">
              <span>Outros rendimentos coletáveis no ano (€)</span>
              <input
                type="number"
                step={1000}
                value={otherIncome}
                onChange={(e) => setOtherIncome(Number(e.target.value) || 0)}
                className="w-32 rounded border border-line bg-bg px-2 py-1 text-right"
              />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>Sua taxa marginal estimada (%)</span>
              <input
                type="number"
                step={0.5}
                value={marginal}
                onChange={(e) => setMarginal(Number(e.target.value) || 0)}
                className="w-32 rounded border border-line bg-bg px-2 py-1 text-right"
              />
            </label>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Saldo do ano</dt>
            <dd className="text-right">{money(pt.balanceMinor, 'EUR', true)}</dd>
            <dt className="text-muted">Taxa autónoma (28%)</dt>
            <dd className="text-right">{money(pt.autonomousTaxMinor, 'EUR')}</dd>
            <dt className="text-muted">Englobamento (estimado)</dt>
            <dd className="text-right">{money(pt.englobamentoTaxMinor, 'EUR')}</dd>
            <dt className="font-semibold">Estimativa</dt>
            <dd className="text-right font-semibold">{money(pt.taxDueMinor, 'EUR')}</dd>
          </dl>
          <p className="text-sm md:col-span-2">{pt.note}</p>
        </div>
      </section>
    </main>
  );
}
