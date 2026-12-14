import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  EMOTION_LABELS,
  VIOLATION_LABELS,
  getInstrument,
  type JournalRecord,
} from '@yestrading/shared';
import { saveLesson, screenshotUrl } from '../lib/api';
import { useApiUrl } from '../lib/apiUrl';
import { CoachAnalysis } from '../components/CoachAnalysis';
import { JournalComments } from '../components/JournalComments';
import { useAuth } from '../lib/auth';
import { hashParam } from '../lib/router';
import { pushToast } from '../lib/connection';
import { money, num, price, rMultiple, toneClass } from '../lib/format';
import {
  downloadText,
  exchangeDateTime,
  journalCsv,
  setupName,
  useAccounts,
  useJournal,
} from '../lib/journal';

const REASON: Record<string, string> = {
  stop: 'Stop',
  target: 'Alvo',
  manual: 'Manual',
  flatten: 'Zerada',
  flatten_eod: 'Zeragem',
  closeout: 'Close-out',
  session_end: 'Fim do pregão',
};

function Detail({ r }: { r: JournalRecord }) {
  const qc = useQueryClient();
  const auth = useAuth();
  const [lesson, setLesson] = useState(r.lesson);
  const [saving, setSaving] = useState(false);
  const d = getInstrument(r.symbol).priceDecimals;
  const f = (x: number | null) => (x === null ? '—' : price(x, d));
  async function save() {
    setSaving(true);
    try {
      await saveLesson(r.id, lesson);
      await qc.invalidateQueries({ queryKey: ['journal'] });
      pushToast({ kind: 'risk', tone: 'success', text: 'Lição salva.' });
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao salvar.',
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="grid gap-4 bg-raised px-3 py-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="grid gap-2 sm:grid-cols-2">
        {(['entry', 'exit'] as const).map((k) => (
          <figure key={k} className="rounded border border-line bg-bg">
            {r.screenshots[k] ? (
              <Shot
                url={screenshotUrl(r.sessionId, r.tradeId, k)}
                alt={`Gráfico na ${k === 'entry' ? 'entrada' : 'saída'} de ${r.tradeId}`}
              />
            ) : (
              <p className="flex h-28 items-center justify-center px-3 text-center text-xs text-muted">
                Sem imagem: o terminal não estava aberto neste momento.
              </p>
            )}
            <figcaption className="px-2 py-1 text-xs text-muted">
              {k === 'entry' ? 'Entrada' : 'Saída'}
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="space-y-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
          <dt className="text-muted">Entrada e saída</dt>
          <dd>
            {f(r.avgEntry)} → {f(r.avgExit)} ({REASON[r.closeReason ?? ''] ?? '—'})
          </dd>
          <dt className="text-muted">Stop e alvo iniciais</dt>
          <dd>
            {f(r.initialStop)} e {f(r.initialTarget)}
            {r.stopAddedLate && <span className="text-warn"> (stop colocado depois)</span>}
          </dd>
          <dt className="text-muted">Custos</dt>
          <dd>{money(r.costsAccountMinor, r.accountCurrency)}</dd>
          <dt className="text-muted">MAE e MFE</dt>
          <dd>
            {r.maeR !== null
              ? `${num(r.maeR)}R e ${num(r.mfeR ?? 0)}R`
              : `${num(r.maePoints)} e ${num(r.mfePoints)} pts`}
          </dd>
          <dt className="text-muted">Duração</dt>
          <dd>
            {r.durationSec < 120 ? `${r.durationSec} s` : `${Math.round(r.durationSec / 60)} min`}
          </dd>
          <dt className="text-muted">Checklist</dt>
          <dd>
            {r.reason
              ? `${r.reason} (confiança ${r.confidence}, ${r.emotion ? EMOTION_LABELS[r.emotion].toLowerCase() : '—'})`
              : 'Sem checklist'}
          </dd>
        </dl>
        <div>
          <h4 className="text-xs text-muted">Aderência ao plano</h4>
          {r.adherent ? (
            <p className="text-up">✓ Seguiu todas as regras do plano</p>
          ) : (
            <ul className="list-inside list-disc text-xs">
              {r.violations.map((v) => (
                <li key={v}>{VIOLATION_LABELS[v]}</li>
              ))}
            </ul>
          )}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">Lição deste trade</span>
          <textarea
            value={lesson}
            onChange={(e) => setLesson(e.target.value)}
            maxLength={2000}
            rows={3}
            className="rounded border border-line bg-bg px-2 py-1.5"
            placeholder="O que fazer igual ou diferente da próxima vez?"
          />
        </label>
        <button
          type="button"
          disabled={saving || lesson === r.lesson}
          onClick={() => void save()}
          className="rounded border border-line px-3 py-1 text-xs hover:bg-panel disabled:opacity-40"
        >
          Salvar lição
        </button>
      </div>
      <div className="lg:col-span-2">
        <CoachAnalysis id={r.id} currency={r.accountCurrency} />
      </div>
      {auth.data?.mode === 'login' && (
        <div className="lg:col-span-2 border-t border-line pt-3">
          <JournalComments journalId={r.id} />
        </div>
      )}
    </div>
  );
}

export function JournalPage() {
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState('');
  const [symbol, setSymbol] = useState('');
  const [adherence, setAdherence] = useState<'all' | 'yes' | 'no'>('all');
  const [open, setOpen] = useState<string | null>(() => hashParam('t'));
  const journal = useJournal(accountId || undefined);

  // link do coach (#/diario?t=ses_x:T3): abre o trade e rola até ele
  useEffect(() => {
    const on = () => {
      const t = hashParam('t');
      if (t) setOpen(t);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    if (open && journal.data)
      document.getElementById(`trade-${open}`)?.scrollIntoView({ block: 'center' });
  }, [open, journal.data]);

  const rows = useMemo(() => {
    const all = journal.data ?? [];
    return all
      .filter(
        (r) =>
          (!symbol || r.symbol === symbol) &&
          (adherence === 'all' || (adherence === 'yes' ? r.adherent : !r.adherent)),
      )
      .slice()
      .reverse();
  }, [journal.data, symbol, adherence]);
  const symbols = useMemo(
    () => [...new Set((journal.data ?? []).map((r) => r.symbol))].sort(),
    [journal.data],
  );

  return (
    <main className="mx-auto max-w-[1400px] space-y-3 px-4 py-4 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Diário</h2>
          <p className="text-sm text-muted">
            Cada trade entra aqui ao fechar, com checklist, aderência ao plano e imagens do gráfico
            na entrada e na saída.
          </p>
        </div>
        <button
          type="button"
          disabled={!rows.length}
          onClick={() =>
            downloadText(
              `yestrading-diario-${new Date().toISOString().slice(0, 10)}.csv`,
              journalCsv([...rows].reverse()),
            )
          }
          className="rounded border border-line px-3 py-1.5 text-sm hover:bg-raised disabled:opacity-40"
        >
          Exportar CSV (Excel)
        </button>
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted">Conta</span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            <option value="">Todas</option>
            {accounts.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.currency}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted">Instrumento</span>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            <option value="">Todos</option>
            {symbols.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted">Plano</span>
          <select
            value={adherence}
            onChange={(e) => setAdherence(e.target.value as typeof adherence)}
            className="rounded border border-line bg-bg px-2 py-1"
          >
            <option value="all">Todos os trades</option>
            <option value="yes">Seguiu o plano</option>
            <option value="no">Violou o plano</option>
          </select>
        </label>
      </div>
      {journal.isPending ? (
        <p className="text-sm text-muted">Carregando o diário…</p>
      ) : journal.isError ? (
        <p className="text-sm text-down">
          Não foi possível carregar o diário. Confira se o servidor está rodando.
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded border border-line bg-panel px-4 py-6 text-sm text-muted">
          Nenhum trade {journal.data?.length ? 'com esses filtros' : 'ainda'}. Abra um pregão em{' '}
          <a href="#/operar" className="text-brand underline">
            Operar
          </a>
          : cada trade fechado aparece aqui.
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-line bg-panel">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-xs text-muted">
              <tr className="border-b border-line">
                {[
                  'Data (bolsa)',
                  'Instrumento',
                  'Lado',
                  'Setup',
                  'Emoção',
                  'Líquido',
                  'R',
                  'Plano',
                  'Imagens',
                ].map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    className={`px-3 py-2 font-normal ${i >= 5 && i <= 6 ? 'text-right' : 'text-left'}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <FragmentRow
                  key={r.id}
                  r={r}
                  open={open === r.id}
                  onToggle={() => setOpen(open === r.id ? null : r.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function FragmentRow({
  r,
  open,
  onToggle,
}: {
  r: JournalRecord;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr id={`trade-${r.id}`} className="border-b border-line/60 hover:bg-raised">
        <td className="px-3 py-1.5">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="text-left underline-offset-2 hover:underline"
          >
            {exchangeDateTime(r)} <span className="text-muted">{r.tradeId}</span>
          </button>
        </td>
        <td className="px-3">{r.symbol}</td>
        <td className={`px-3 ${r.direction === 'long' ? 'text-up' : 'text-down'}`}>
          {r.direction === 'long' ? 'Compra' : 'Venda'}
        </td>
        <td className="px-3">{setupName(r.setupId)}</td>
        <td className="px-3">{r.emotion ? EMOTION_LABELS[r.emotion] : '—'}</td>
        <td className={`px-3 text-right ${toneClass(r.netAccountMinor)}`}>
          {money(r.netAccountMinor, r.accountCurrency, true)}
        </td>
        <td className={`px-3 text-right ${toneClass(r.r ?? 0)}`}>{rMultiple(r.r)}</td>
        <td className="px-3">
          {r.adherent ? (
            <span className="text-up">✓ Seguiu</span>
          ) : (
            <span className="text-down">
              ✗ {r.violations.length} {r.violations.length === 1 ? 'regra' : 'regras'}
            </span>
          )}
        </td>
        <td className="px-3 text-xs text-muted">
          {[r.screenshots.entry && 'entrada', r.screenshots.exit && 'saída']
            .filter(Boolean)
            .join(' e ') || '—'}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="p-0">
            <Detail r={r} />
          </td>
        </tr>
      )}
    </>
  );
}

function Shot({ url, alt }: { url: string; alt: string }) {
  const src = useApiUrl(url);
  if (!src) return <div className="h-28 animate-pulse rounded-t bg-raised" aria-label={alt} />;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={alt} className="w-full rounded-t" loading="lazy" />
    </a>
  );
}
