import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  REGIONS,
  rankMarkets,
  regionFromLocale,
  type HomeRegion,
  type MarketFit,
} from '@yestrading/coach';
import { getInstrument, type AccountSummary } from '@yestrading/shared';
import { fetchAccounts } from '../lib/api';
import { STATIC_PREVIEW } from '../lib/env';
import { pushToast } from '../lib/connection';
import { getLocale } from '../lib/i18n';
import { useJournal } from '../lib/journal';
import { usePlan } from '../lib/plan';

const REGION_KEY = 'yes.region.v1';

/** Contas padrão de um usuário novo: usadas na prévia sem servidor. */
const DEMO_ACCOUNTS: AccountSummary[] = [
  {
    id: 'demo-brl',
    currency: 'BRL',
    initialMinor: 20_000_00,
    balanceMinor: 20_000_00,
    createdAt: 0,
  },
  {
    id: 'demo-eur',
    currency: 'EUR',
    initialMinor: 10_000_00,
    balanceMinor: 10_000_00,
    createdAt: 0,
  },
  {
    id: 'demo-usd',
    currency: 'USD',
    initialMinor: 10_000_00,
    balanceMinor: 10_000_00,
    createdAt: 0,
  },
];

function loadRegion(): HomeRegion {
  try {
    const v = localStorage.getItem(REGION_KEY);
    if (v === 'BR' || v === 'PT') return v;
  } catch {
    // sem armazenamento: usa o idioma
  }
  return regionFromLocale(getLocale());
}

/** Ranking de mercados para o aluno (país, contas, plano e prática no diário). */
export function useMarketFocus() {
  const [region, setRegionState] = useState<HomeRegion>(loadRegion);
  const accountsQ = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
    enabled: !STATIC_PREVIEW,
  });
  const accounts = { data: STATIC_PREVIEW ? DEMO_ACCOUNTS : accountsQ.data };
  const { plan } = usePlan();
  const journal = useJournal();
  const [nowMs] = useState(() => Date.now());
  const ranked = useMemo(() => {
    if (!accounts.data?.length) return null;
    const practice: Record<string, number> = {};
    for (const r of journal.data ?? []) practice[r.symbol] = (practice[r.symbol] ?? 0) + 1;
    return rankMarkets({
      region,
      accounts: accounts.data,
      riskPerTradePct: plan.riskPerTradePct,
      planMarkets: plan.markets,
      practice,
      nowMs,
    });
  }, [region, accounts.data, plan.riskPerTradePct, plan.markets, journal.data, nowMs]);
  const setRegion = (r: HomeRegion) => {
    setRegionState(r);
    try {
      localStorage.setItem(REGION_KEY, r);
    } catch {
      // preferência vale só nesta aba
    }
  };
  return { region, setRegion, ranked, focus: ranked?.find((f) => f.verdict === 'foco') ?? null };
}

const nameOf = (symbol: string) => {
  const s = getInstrument(symbol);
  return `${s.name} (${s.mirrors})`;
};
const pct = (x: number) =>
  `${(x * 100).toLocaleString(getLocale(), { maximumFractionDigits: 1 })}%`;

/**
 * Indicação clara de UM mercado para focar, com os motivos em números, as alternativas e o que
 * evitar por enquanto. Trocar de mercado o tempo todo zera o aprendizado do comportamento do preço.
 */
export function MarketFocus({
  state,
  selected,
  onUse,
}: {
  state: ReturnType<typeof useMarketFocus>;
  selected: string;
  onUse: (symbol: string) => void;
}) {
  const { region, setRegion, ranked, focus } = state;
  const { plan, save } = usePlan();
  const [saving, setSaving] = useState(false);
  if (!ranked) return null;
  const alternatives = ranked.filter((f) => f.verdict === 'alternativa');
  const avoid = ranked.filter((f) => f.verdict === 'evitar');
  const planIsFocused = focus && plan.markets.length === 1 && plan.markets[0] === focus.symbol;

  async function pinToPlan(f: MarketFit) {
    setSaving(true);
    try {
      await save({ ...plan, markets: [f.symbol] });
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: `Plano com um mercado só: ${f.symbol}. Entradas em outro instrumento ficam marcadas como fora do plano.`,
      });
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao salvar o plano.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby="focus-h"
      className="rounded border border-brand/60 bg-panel lg:col-span-2"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h2 id="focus-h" className="text-lg font-semibold">
          Seu mercado de foco
        </h2>
        <label className="flex items-center gap-2 text-xs text-muted">
          Você opera a partir de
          <select
            value={region}
            onChange={(e) => setRegion(e.target.value as HomeRegion)}
            className="rounded border border-line bg-bg px-2 py-1 text-sm text-text"
          >
            {(Object.keys(REGIONS) as HomeRegion[]).map((r) => (
              <option key={r} value={r}>
                {REGIONS[r].label}
              </option>
            ))}
          </select>
        </label>
      </header>
      {focus ? (
        <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div>
            <p className="text-2xl font-semibold">
              <span aria-hidden className="text-brand">
                ★{' '}
              </span>
              {focus.symbol}
            </p>
            <p className="text-sm text-muted">{nameOf(focus.symbol)}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted">Stop típico</dt>
                <dd>
                  {focus.stopPoints.toLocaleString(getLocale(), { maximumFractionDigits: 5 })} pts
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Cabem no seu risco</dt>
                <dd>
                  {focus.units}{' '}
                  {focus.units === 1
                    ? getInstrument(focus.symbol).unitLabel.replace(/s$/, '')
                    : getInstrument(focus.symbol).unitLabel}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Custo por ida e volta</dt>
                <dd>{pct(focus.costOfStop)} do stop</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Pregão no seu horário</dt>
                <dd>{focus.localHours}</dd>
              </div>
            </dl>
            <ul className="mt-3 space-y-1 text-sm">
              {focus.pros.map((p) => (
                <li key={p} className="flex gap-2">
                  <span aria-hidden className="text-up">
                    ✓
                  </span>
                  {p}
                </li>
              ))}
              {focus.cons.slice(0, 2).map((c) => (
                <li key={c} className="flex gap-2 text-muted">
                  <span aria-hidden className="text-warn">
                    !
                  </span>
                  {c}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              {selected !== focus.symbol && (
                <button
                  type="button"
                  onClick={() => onUse(focus.symbol)}
                  className="rounded bg-brand px-3 py-1.5 text-sm font-semibold text-bg"
                >
                  Operar {focus.symbol}
                </button>
              )}
              {!planIsFocused && !STATIC_PREVIEW && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void pinToPlan(focus)}
                  className="rounded border border-line px-3 py-1.5 text-sm disabled:opacity-40"
                >
                  Deixar só {focus.symbol} no plano
                </button>
              )}
              {planIsFocused && !STATIC_PREVIEW && (
                <p className="text-sm text-up">Seu plano já tem só este mercado.</p>
              )}
            </div>
          </div>
          <div className="space-y-3 text-sm">
            <p className="rounded bg-raised px-3 py-2">
              Um mercado só até ter <strong>30 trades</strong> nele. Cada mercado tem ritmo, horário
              e custo próprios: trocar o tempo todo zera o que você aprendeu e impede medir se o seu
              processo funciona.
            </p>
            {alternatives.length > 0 && (
              <div>
                <h3 className="text-xs text-muted">Alternativas (se o foco não servir)</h3>
                <ul className="mt-1 space-y-1">
                  {alternatives.map((f) => (
                    <li key={f.symbol}>
                      <span className="font-semibold">{f.symbol}</span>{' '}
                      <span className="text-muted">
                        {f.cons[0] ?? f.pros[0] ?? nameOf(f.symbol)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <details>
              <summary className="cursor-pointer text-xs text-muted">
                Evite por enquanto ({avoid.length})
              </summary>
              <ul className="mt-1 space-y-1">
                {avoid.map((f) => (
                  <li key={f.symbol}>
                    <span className="font-semibold">{f.symbol}</span>{' '}
                    <span className="text-muted">{f.blocker ?? f.cons[0]}</span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      ) : (
        <p className="p-4 text-sm">
          Nenhum mercado cabe hoje no seu risco por trade e nas suas contas. Reveja o risco no Plano
          ou faça o reset da conta.
        </p>
      )}
    </section>
  );
}
