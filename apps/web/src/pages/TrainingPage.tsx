import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { syncSummarySchema } from '@yestrading/shared';
import {
  fetchSync,
  fetchTraining,
  importSync,
  startChallenge,
  startDrill,
  stopChallenge,
  stopDrill,
  type TrainingOverview,
} from '../lib/api';
import { pushToast } from '../lib/connection';
import { downloadText, useAccounts } from '../lib/journal';
import { money, pct, toneClass } from '../lib/format';
import { getLocale } from '../lib/i18n';

const fail = (e: unknown) =>
  pushToast({
    kind: 'reject',
    tone: 'error',
    text: e instanceof Error ? e.message : 'Falha na operação.',
  });

function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section className="rounded border border-line bg-panel" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-3 py-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      <div className="px-3 py-3 text-sm">{children}</div>
    </section>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <div
      className="h-1.5 w-full rounded bg-raised"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <div
        className="h-1.5 rounded bg-brand"
        style={{ width: `${Math.min(100, (value / max) * 100)}%` }}
      />
    </div>
  );
}

function Drills({ data, reload }: { data: TrainingOverview; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function toggle(id: TrainingOverview['drills'][number]['id'], active: boolean) {
    setBusy(id);
    try {
      await (active ? stopDrill(id) : startDrill(id));
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {data.drills.map((d) => (
        <li key={d.id} className="space-y-2 rounded border border-line bg-bg px-3 py-2">
          <div className="flex items-baseline justify-between gap-2">
            <h4 className="font-medium">{d.name}</h4>
            {d.completedAt && <span className="text-xs text-up">✓ Concluído</span>}
          </div>
          <p className="text-xs text-muted">{d.description}</p>
          {d.progress && (
            <div className="space-y-1">
              <Bar value={d.progress.done} max={d.progress.target} />
              <p className="text-xs tabular-nums text-muted">
                {d.progress.done}/{d.progress.target} · conta os pregões abertos depois de{' '}
                {new Date(d.startedAt!).toLocaleString(getLocale(), {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            </div>
          )}
          <button
            type="button"
            disabled={busy === d.id}
            onClick={() => void toggle(d.id, d.active)}
            className={`rounded px-3 py-1 text-xs ${d.active ? 'border border-line hover:bg-raised' : 'bg-brand font-semibold text-bg'} disabled:opacity-40`}
          >
            {d.active ? 'Encerrar drill' : 'Iniciar drill'}
          </button>
        </li>
      ))}
    </ul>
  );
}

function PropChallenge({ data, reload }: { data: TrainingOverview; reload: () => Promise<void> }) {
  const accounts = useAccounts();
  const [acc, setAcc] = useState('');
  const [target, setTarget] = useState(6);
  const [daily, setDaily] = useState(2);
  const [dd, setDd] = useState(4);
  const [busy, setBusy] = useState(false);
  const accountId = acc || accounts.data?.[0]?.id || '';
  const c = data.challenge;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{data.propReality}</p>
      {c ? (
        <div className="space-y-2">
          <p>
            Status:{' '}
            <strong
              className={
                c.result.status === 'aprovado'
                  ? 'text-up'
                  : c.result.status === 'reprovado'
                    ? 'text-down'
                    : ''
              }
            >
              {c.result.status}
            </strong>{' '}
            <span className="text-muted">— {c.result.reason}</span>
          </p>
          <p className="text-xs text-muted">
            Conta os pregões desta conta abertos depois de{' '}
            {new Date(c.config.startedAt).toLocaleString(getLocale(), {
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            })}
            .
          </p>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-muted">Resultado</dt>
              <dd className={`tabular-nums ${toneClass(c.result.pnlMinor)}`}>
                {money(c.result.pnlMinor, c.currency, true)} / meta{' '}
                {money(c.config.targetPct * c.config.startBalanceMinor, c.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Pior dia</dt>
              <dd className="tabular-nums">
                {money(c.result.worstDayMinor, c.currency)} / limite{' '}
                {money(-c.config.dailyLossPct * c.config.startBalanceMinor, c.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Drawdown máximo</dt>
              <dd className="tabular-nums">
                {money(c.result.maxDrawdownMinor, c.currency)} / limite{' '}
                {money(c.config.maxDrawdownPct * c.config.startBalanceMinor, c.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Trades e dias</dt>
              <dd className="tabular-nums">
                {c.result.trades} em {c.result.days} dia(s)
              </dd>
            </div>
          </dl>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(stopChallenge)}
            className="rounded border border-line px-3 py-1 text-xs hover:bg-raised"
          >
            {c.result.status === 'em andamento' ? 'Abandonar desafio' : 'Encerrar e começar outro'}
          </button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              startChallenge({
                accountId,
                targetPct: target / 100,
                dailyLossPct: daily / 100,
                maxDrawdownPct: dd / 100,
              }),
            );
          }}
        >
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted">Conta</span>
            <select
              value={accountId}
              onChange={(e) => setAcc(e.target.value)}
              className="rounded border border-line bg-bg px-2 py-1 text-sm"
            >
              {accounts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.currency}: {money(a.balanceMinor, a.currency)}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              ['Meta (%)', target, setTarget, 1, 30],
              ['Perda diária máx. (%)', daily, setDaily, 0.5, 10],
              ['Drawdown máx. (%)', dd, setDd, 1, 20],
            ] as const
          ).map(([label, v, set, min, max]) => (
            <label key={label} className="flex flex-col gap-1 text-xs">
              <span className="text-muted">{label}</span>
              <input
                type="number"
                step={0.5}
                min={min}
                max={max}
                value={v}
                onChange={(e) => set(Number(e.target.value))}
                className="w-24 rounded border border-line bg-bg px-2 py-1 text-sm tabular-nums"
              />
            </label>
          ))}
          <button
            type="submit"
            disabled={busy || !accountId}
            className="rounded bg-brand px-3 py-1.5 text-xs font-semibold text-bg disabled:opacity-40"
          >
            Começar desafio
          </button>
        </form>
      )}
    </div>
  );
}

function SyncChallenge() {
  const qc = useQueryClient();
  const sync = useQuery({ queryKey: ['sync'], queryFn: fetchSync });
  const file = useRef<HTMLInputElement>(null);
  const s = sync.data;

  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      const parsed = syncSummarySchema.safeParse(JSON.parse(await f.text()));
      if (!parsed.success) throw new Error('Arquivo de resumo inválido.');
      await importSync(parsed.data);
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: `Resumo de ${parsed.data.name} importado.`,
      });
      await qc.invalidateQueries({ queryKey: ['sync'] });
    } catch (e) {
      fail(e instanceof SyntaxError ? new Error('O arquivo não é um JSON válido.') : e);
    } finally {
      if (file.current) file.current.value = '';
    }
  }

  if (sync.isPending) return <p className="text-muted">Carregando…</p>;
  if (sync.isError || !s) return <p className="text-down">Não foi possível carregar o desafio.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        Todo mundo opera o mesmo pregão ({s.symbol}, código{' '}
        <strong className="text-text">{s.code}</strong>) e compara o{' '}
        <strong className="text-text">score de processo</strong> (0–100: aderência, risco e
        disciplina). Ranking por processo, nunca por lucro. Troque os resumos por arquivo.
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href={`#/operar?seed=${encodeURIComponent(s.code)}&mode=prova`}
          className="rounded bg-brand px-3 py-1 text-xs font-semibold text-bg"
        >
          Abrir o pregão do desafio
        </a>
        <button
          type="button"
          disabled={!s.mine}
          onClick={() =>
            s.mine && downloadText(`yestrading-${s.code}.json`, JSON.stringify(s.mine, null, 2))
          }
          className="rounded border border-line px-3 py-1 text-xs hover:bg-raised disabled:opacity-40"
        >
          Exportar meu resumo
        </button>
        <label className="cursor-pointer rounded border border-line px-3 py-1 text-xs hover:bg-raised">
          Importar resumo de outra pessoa
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </label>
      </div>
      {!s.mine && (
        <p className="text-xs text-muted">
          Encerre um pregão com o código de hoje para gerar o seu resumo.
        </p>
      )}
      {s.ranking.length > 0 && (
        <table className="w-full text-xs">
          <thead className="text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1 text-left font-normal">
                #
              </th>
              <th scope="col" className="text-left font-normal">
                Nome
              </th>
              <th scope="col" className="text-right font-normal">
                Score
              </th>
              <th scope="col" className="text-right font-normal">
                Aderência
              </th>
              <th scope="col" className="text-right font-normal">
                Risco
              </th>
              <th scope="col" className="text-right font-normal">
                Disciplina
              </th>
              <th scope="col" className="text-right font-normal">
                Trades
              </th>
            </tr>
          </thead>
          <tbody>
            {s.ranking.map((r, i) => (
              <tr
                key={r.id}
                className={`border-b border-line/50 ${r.id === 'mine' ? 'text-brand' : ''}`}
              >
                <td className="py-1 tabular-nums">{i + 1}</td>
                <td>{r.name}</td>
                <td className="text-right font-semibold tabular-nums">{r.score}</td>
                <td className="text-right tabular-nums">{pct(r.adherence, 0)}</td>
                <td className="text-right tabular-nums">{pct(r.risk, 0)}</td>
                <td className="text-right tabular-nums">{pct(r.discipline, 0)}</td>
                <td className="text-right tabular-nums">{r.trades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function TrainingPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['training'], queryFn: fetchTraining });
  const reload = () => qc.invalidateQueries({ queryKey: ['training'] });
  const d = q.data;
  return (
    <main className="mx-auto max-w-[1400px] space-y-3 px-4 py-4 lg:px-6">
      <div>
        <h2 className="text-xl font-semibold">Treino</h2>
        <p className="max-w-[80ch] text-sm text-muted">
          Drills, cenários e desafios para treinar processo. Conquistas só por disciplina: aqui não
          há recompensa por lucro.
        </p>
      </div>
      {q.isPending ? (
        <p className="text-sm text-muted">Carregando…</p>
      ) : q.isError || !d ? (
        <p className="text-sm text-down">
          Não foi possível carregar o treino. Confira se o servidor está rodando.
        </p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded border border-line bg-panel px-3 py-2.5">
              <p className="text-xs text-muted">Score de processo (todos os trades)</p>
              <p className="text-xl font-semibold tabular-nums">
                {d.process.overall ? d.process.overall.score : '—'}
              </p>
              {d.process.overall && (
                <p className="text-xs text-muted">
                  aderência {pct(d.process.overall.adherence, 0)}, risco{' '}
                  {pct(d.process.overall.risk, 0)}, disciplina{' '}
                  {pct(d.process.overall.discipline, 0)} · {d.process.overall.n} trades
                </p>
              )}
            </div>
            <div className="rounded border border-line bg-panel px-3 py-2.5">
              <p className="text-xs text-muted">Último pregão</p>
              <p className="text-xl font-semibold tabular-nums">{d.process.last?.score ?? '—'}</p>
              {d.process.last && (
                <p className="text-xs text-muted">
                  {d.process.last.date} · {d.process.last.symbol} · {d.process.last.n ?? 0} trades
                </p>
              )}
            </div>
            <div className="rounded border border-line bg-panel px-3 py-2.5">
              <p className="text-xs text-muted">Apoio do coach</p>
              <p className="text-xl font-semibold">{d.support.level}</p>
              <p className="text-xs text-muted">{d.support.reason}</p>
            </div>
          </div>

          <Section title="Drills">
            <Drills data={d} reload={reload} />
          </Section>

          <Section title="Cenários prontos">
            <p className="mb-2 text-xs text-muted">
              Cada cenário força uma condição de mercado para treinar mecânica e disciplina. Se
              houver um pregão em andamento, encerre-o antes.
            </p>
            <ul className="flex flex-wrap gap-2">
              {d.scenarios
                .filter((s) => s.id !== 'auto')
                .map((s) => (
                  <li key={s.id}>
                    <a
                      href={`#/operar?scenario=${s.id}`}
                      className="inline-block rounded border border-line px-3 py-1 text-xs hover:bg-raised"
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
            </ul>
          </Section>

          <div className="grid gap-3 lg:grid-cols-2">
            <Section title="Desafio estilo mesa proprietária (simulado, sem taxa)">
              <PropChallenge data={d} reload={reload} />
            </Section>
            <Section title="Desafio sincronizado">
              <SyncChallenge />
            </Section>
          </div>

          <Section title="Conquistas (só disciplina)">
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {d.achievements.map((a) => (
                <li
                  key={a.id}
                  className={`rounded border px-3 py-2 ${a.earned ? 'border-up/50' : 'border-line'}`}
                >
                  <p className="font-medium">
                    {a.earned ? <span className="text-up">✓ </span> : null}
                    {a.label}
                  </p>
                  <p className="text-xs text-muted">{a.description}</p>
                  <p className="text-xs tabular-nums text-muted">
                    {a.earned && a.earnedAt
                      ? `Conquistada em ${new Date(a.earnedAt).toLocaleDateString(getLocale())}`
                      : `Progresso ${a.progress}`}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </main>
  );
}
