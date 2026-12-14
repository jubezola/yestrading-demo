import { useState } from 'react';
import { getInstrument } from '@yestrading/shared';
import type { LiveSessionState } from '../lib/connection';
import { request, useConnection } from '../lib/connection';
import { money, num, pct, price as fmtPrice, rMultiple, stepTimes, toneClass } from '../lib/format';

const ORDER_TYPE: Record<string, string> = {
  market: 'Mercado',
  limit: 'Limite',
  stop: 'Stop',
  stop_limit: 'Stop-limite',
  trailing_stop: 'Trailing',
};
const ROLE: Record<string, string> = {
  entry: 'Entrada',
  stop: 'Stop',
  target: 'Alvo',
  single: '',
  oco: 'OCO',
};
const REASON: Record<string, string> = {
  stop: 'Stop',
  target: 'Alvo',
  manual: 'Manual',
  flatten: 'Zerada',
  flatten_eod: 'Zeragem',
  closeout: 'Close-out',
  session_end: 'Fim do pregão',
};
const RISK_REASON: Record<string, string> = {
  daily_loss: 'perda diária',
  daily_loss_r: 'perda diária em R',
  weekly_loss: 'perda semanal',
  consecutive_losses: 'perdas seguidas',
};

export function AccountPanel({ session }: { session: LiveSessionState }) {
  const a = session.account;
  const r = session.risk;
  const cur = a.currency;
  const level = a.marginLevel;
  return (
    <section aria-labelledby="acc-h" className="rounded border border-line bg-panel">
      <header className="flex items-baseline justify-between border-b border-line px-3 py-1.5">
        <h2 id="acc-h" className="text-sm font-semibold">
          Conta {cur}
        </h2>
        <span className={`text-xs ${r.status === 'ok' ? 'text-muted' : 'text-down'}`}>
          {r.status === 'ok'
            ? `${r.tradesToday} trades hoje`
            : r.status === 'paused'
              ? `Pausa: ${RISK_REASON[r.reason ?? ''] ?? ''}`
              : `Bloqueada: ${RISK_REASON[r.reason ?? ''] ?? ''}`}
        </span>
      </header>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 px-3 py-2 text-xs">
        <dt className="text-muted">Saldo</dt>
        <dd className="text-right">{money(a.cashMinor, cur)}</dd>
        <dt className="text-muted">Patrimônio</dt>
        <dd className="text-right">{money(a.equityMinor, cur)}</dd>
        <dt className="text-muted">Resultado do dia</dt>
        <dd className={`text-right ${toneClass(a.dailyPnlMinor)}`}>
          {money(a.dailyPnlMinor, cur, true)}
        </dd>
        <dt className="text-muted">Resultado em R</dt>
        <dd className={`text-right ${toneClass(r.dailyR)}`}>{rMultiple(r.dailyR)}</dd>
        <dt className="text-muted">Margem usada</dt>
        <dd className="text-right">{money(a.marginUsedMinor, cur)}</dd>
        <dt className="text-muted">Nível de margem</dt>
        <dd className={`text-right ${level !== null && level < 1 ? 'text-down' : ''}`}>
          {level === null ? '—' : pct(level, 0)}
        </dd>
      </dl>
    </section>
  );
}

function PositionAndOrders({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  const p = session.position;
  const cur = session.account.currency;
  const f = (x: number | null | undefined) =>
    x === null || x === undefined ? '—' : fmtPrice(x, spec.priceDecimals);
  return (
    <div className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div>
        <h3 className="mb-1 text-xs text-muted">Posição</h3>
        {!p ? (
          <p className="text-sm text-muted">Sem posição aberta.</p>
        ) : (
          <div className="space-y-1.5 text-sm">
            <p>
              <span className={p.qty > 0 ? 'text-up' : 'text-down'}>
                {p.qty > 0 ? 'Comprado' : 'Vendido'} {Math.abs(p.qty)}
              </span>
              <span className="text-muted"> a </span>
              {f(p.avgPrice)}
              <span className="text-muted"> ({p.tradeId})</span>
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
              <dt className="text-muted">Aberto</dt>
              <dd className={toneClass(p.unrealizedAccountMinor)}>
                {money(p.unrealizedAccountMinor, cur, true)}{' '}
                {p.r !== null && <span>({rMultiple(p.r)})</span>}
              </dd>
              <dt className="text-muted">Stop e alvo</dt>
              <dd>
                {f(p.stop)} e {f(p.target)}
              </dd>
              <dt className="text-muted">MAE e MFE</dt>
              <dd>
                <span className="text-down">{num(p.maePoints)}</span> e{' '}
                <span className="text-up">+{num(p.mfePoints)}</span> pts
              </dd>
            </dl>
            <button
              type="button"
              onClick={() => void request({ type: 'position.flatten' })}
              className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised"
            >
              Zerar posição
            </button>
          </div>
        )}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-xs text-muted">Ordens ativas ({session.orders.length})</h3>
          {session.orders.length > 0 && (
            <button
              type="button"
              onClick={() => void request({ type: 'orders.cancelAll' })}
              className="text-xs text-muted underline hover:text-text"
            >
              Cancelar todas
            </button>
          )}
        </div>
        {session.orders.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma ordem ativa.</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-muted">
              <tr>
                <th scope="col" className="py-0.5 text-left font-normal">
                  Ordem
                </th>
                <th scope="col" className="text-left font-normal">
                  Tipo
                </th>
                <th scope="col" className="text-right font-normal">
                  Qtd
                </th>
                <th scope="col" className="text-right font-normal">
                  Preço
                </th>
                <th scope="col" className="sr-only">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody>
              {session.orders.map((o) => (
                <tr key={o.id} className="border-t border-line/60">
                  <td className={`py-1 ${o.side === 'buy' ? 'text-up' : 'text-down'}`}>
                    {o.side === 'buy' ? 'Compra' : 'Venda'}{' '}
                    <span className="text-muted">{o.id}</span>
                  </td>
                  <td>
                    {ORDER_TYPE[o.type]} {ROLE[o.role]}
                    {o.status === 'held' && <span className="text-muted"> (aguarda entrada)</span>}
                  </td>
                  <td className="text-right">
                    {o.filled > 0 ? `${o.filled}/` : ''}
                    {o.qty}
                  </td>
                  <td className="text-right">
                    {f(o.type === 'limit' ? o.limit : (o.stop ?? o.limit))}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => void request({ type: 'order.cancel', id: o.id })}
                      className="text-muted underline hover:text-down"
                      aria-label={`Cancelar ${o.id}`}
                    >
                      Cancelar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Trades({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  const cur = session.account.currency;
  const t = session.trades;
  if (t.length === 0)
    return <p className="p-3 text-sm text-muted">Nenhum trade encerrado nesta sessão.</p>;
  const time = (step: number | null) =>
    step === null
      ? '—'
      : stepTimes(session.meta.openEpochMs, step, session.meta.venueId).exchange.slice(0, 5);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-xs">
        <thead className="text-muted">
          <tr>
            {[
              'Trade',
              'Lado',
              'Entrada',
              'Saída',
              'Qtd',
              'Stop',
              'Bruto',
              'Custos',
              'Líquido',
              'R',
              'MAE / MFE (R)',
              'Saída por',
            ].map((h) => (
              <th key={h} scope="col" className="px-2 py-1 text-right font-normal first:text-left">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...t].reverse().map((x) => (
            <tr key={x.id} className="border-t border-line/60">
              <th scope="row" className="px-2 py-1 text-left font-normal">
                {x.id} <span className="text-muted">{time(x.openStep)}</span>
              </th>
              <td className={`px-2 text-right ${x.direction === 'long' ? 'text-up' : 'text-down'}`}>
                {x.direction === 'long' ? 'Compra' : 'Venda'}
              </td>
              <td className="px-2 text-right">{fmtPrice(x.avgEntry, spec.priceDecimals)}</td>
              <td className="px-2 text-right">
                {x.avgExit !== null ? fmtPrice(x.avgExit, spec.priceDecimals) : '—'}
              </td>
              <td className="px-2 text-right">{x.entryQty}</td>
              <td className="px-2 text-right">
                {x.initialStop !== null ? (
                  fmtPrice(x.initialStop, spec.priceDecimals)
                ) : (
                  <span className="text-down">sem stop</span>
                )}
              </td>
              <td className={`px-2 text-right ${toneClass(x.grossMinor)}`}>
                {money(x.grossMinor, spec.currency, true)}
              </td>
              <td className="px-2 text-right text-muted">{money(x.costsMinor, spec.currency)}</td>
              <td className={`px-2 text-right ${toneClass(x.netAccountMinor)}`}>
                {money(x.netAccountMinor, cur, true)}
              </td>
              <td className={`px-2 text-right ${toneClass(x.r ?? 0)}`}>{rMultiple(x.r)}</td>
              <td className="px-2 text-right">
                {x.maeR !== null
                  ? `${num(x.maeR)} / ${num(x.mfeR ?? 0)}`
                  : `${num(x.maePoints)} / ${num(x.mfePoints)} pts`}
              </td>
              <td className="px-2 text-right">{REASON[x.closeReason ?? ''] ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Fills({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  if (session.fills.length === 0)
    return <p className="p-3 text-sm text-muted">Nenhuma execução ainda.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-xs">
        <thead className="text-muted">
          <tr>
            {['Hora', 'Lado', 'Qtd', 'Preço', 'Liquidez', 'Corretagem', 'Emolumentos', 'Trade'].map(
              (h) => (
                <th
                  key={h}
                  scope="col"
                  className="px-2 py-1 text-right font-normal first:text-left"
                >
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {[...session.fills].reverse().map((f) => (
            <tr key={f.id} className="border-t border-line/60">
              <td className="px-2 py-1">
                {stepTimes(session.meta.openEpochMs, f.step, session.meta.venueId).exchange}
              </td>
              <td className={`px-2 text-right ${f.side === 'buy' ? 'text-up' : 'text-down'}`}>
                {f.side === 'buy' ? 'Compra' : 'Venda'}
              </td>
              <td className="px-2 text-right">{f.qty}</td>
              <td className="px-2 text-right">{fmtPrice(f.price, spec.priceDecimals)}</td>
              <td className="px-2 text-right text-muted">
                {f.liquidity === 'maker' ? 'passiva' : 'agressora'}
              </td>
              <td className="px-2 text-right">{money(f.commission, spec.currency)}</td>
              <td className="px-2 text-right">{money(f.exchangeFee, spec.currency)}</td>
              <td className="px-2 text-right text-muted">{f.tradeId}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Events({ session }: { session: LiveSessionState }) {
  const events = useConnection((s) => s.events);
  const tone = {
    info: 'text-text',
    success: 'text-up',
    warn: 'text-warn',
    error: 'text-down',
  } as const;
  return (
    <div className="grid gap-3 p-3 md:grid-cols-2">
      <div>
        <h3 className="mb-1 text-xs text-muted">Calendário do dia (fictício)</h3>
        {session.meta.calendar.length === 0 ? (
          <p className="text-sm text-muted">Sem eventos programados hoje.</p>
        ) : (
          <ul className="space-y-0.5 text-xs">
            {session.meta.calendar.map((e) => (
              <li key={e.step} className={e.step <= session.market.step ? 'text-muted' : ''}>
                {e.time} {e.name}{' '}
                {e.impact === 'high' && <span className="text-warn">(alto impacto)</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="mb-1 text-xs text-muted">Eventos da sessão</h3>
        {events.length === 0 ? (
          <p className="text-sm text-muted">Nada por enquanto.</p>
        ) : (
          <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
            {[...events].reverse().map((e) => (
              <li key={e.id} className={tone[e.tone]}>
                <span className="text-muted">
                  {stepTimes(session.meta.openEpochMs, e.step, session.meta.venueId).exchange}{' '}
                </span>
                {e.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Setups detectados pelo scanner no modo Treino (no modo Prova fica desligado). */
function Scanner({ session }: { session: LiveSessionState }) {
  if (session.meta.mode === 'prova')
    return (
      <p className="px-3 py-3 text-sm text-muted">
        Modo Prova: o scanner fica desligado. Identifique os setups sozinho; o coach avalia depois,
        no diário.
      </p>
    );
  if (!session.signals.length)
    return (
      <p className="px-3 py-3 text-sm text-muted">
        Nenhum setup do playbook detectado até agora. O scanner olha só as barras de 1 min já
        fechadas.
      </p>
    );
  return (
    <ul className="divide-y divide-line/60 text-xs">
      {[...session.signals].reverse().map((g) => (
        <li key={g.id} className="px-3 py-1.5">
          <span className={g.direction === 'long' ? 'text-up' : 'text-down'}>
            {g.direction === 'long' ? '▲' : '▼'}
          </span>{' '}
          <span className="font-medium">{g.name}</span> <span className="text-muted">{g.time}</span>
          <p className="text-muted">{g.text}</p>
        </li>
      ))}
    </ul>
  );
}

const TABS = ['Posição e ordens', 'Trades', 'Execuções', 'Scanner', 'Eventos'] as const;

export function BottomTabs({ session }: { session: LiveSessionState }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Posição e ordens');
  const count: Partial<Record<(typeof TABS)[number], number>> = {
    Trades: session.trades.length,
    Execuções: session.fills.length,
    Scanner: session.signals.length,
  };
  return (
    <section
      aria-label="Posição, ordens e histórico"
      className="rounded border border-line bg-panel"
    >
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line px-2">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`whitespace-nowrap border-b-2 px-2.5 py-1.5 text-xs ${tab === t ? 'border-brand text-text' : 'border-transparent text-muted hover:text-text'}`}
          >
            {t}
            {count[t] ? ` (${count[t]})` : ''}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="max-h-72 overflow-y-auto">
        {tab === 'Posição e ordens' && <PositionAndOrders session={session} />}
        {tab === 'Trades' && <Trades session={session} />}
        {tab === 'Execuções' && <Fills session={session} />}
        {tab === 'Scanner' && <Scanner session={session} />}
        {tab === 'Eventos' && <Events session={session} />}
      </div>
    </section>
  );
}
