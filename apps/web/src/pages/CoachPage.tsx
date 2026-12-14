import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CoachRef, CoachStatusDto, Currency } from '@yestrading/shared';
import { fetchCoachStatus, fetchDebrief, streamCoachChat } from '../lib/api';
import { LinkedText } from '../components/CoachAnalysis';
import { useAccounts, useJournal } from '../lib/journal';
import { journalLink } from '../lib/router';
import { money, num, pct, rMultiple, toneClass } from '../lib/format';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  pending?: boolean;
  mode?: 'llm' | 'rules' | 'guardrail';
  notice?: string | null;
  refs?: CoachRef[];
  tools?: string[];
  error?: string;
}

const MODE_LABEL = {
  llm: 'LLM, números conferidos',
  rules: 'regras',
  guardrail: 'guardrail',
} as const;
const PROVIDER_LABEL: Record<CoachStatusDto['active'], string> = {
  rules: 'Só regras',
  ollama: 'Ollama (local)',
  openai_compat: 'Servidor compatível com OpenAI',
  anthropic: 'Anthropic',
};

function StatusCard({
  status,
  tokens,
  cost,
}: {
  status?: CoachStatusDto;
  tokens: [number, number];
  cost: number;
}) {
  if (!status) return <p className="text-xs text-muted">Verificando o provedor do coach…</p>;
  const llm = status.active !== 'rules';
  return (
    <section
      className="space-y-1 rounded border border-line bg-panel px-3 py-2.5 text-xs"
      aria-label="Provedor do coach"
    >
      <p>
        <span className="text-muted">Provedor: </span>
        <strong>{PROVIDER_LABEL[status.active]}</strong>
        {status.model && <span className="text-muted"> · {status.model}</span>}
      </p>
      <p className="text-muted">{status.message}</p>
      {status.remote && (
        <p className="rounded border border-warn/40 px-2 py-1 text-warn">
          Os dados dos trades usados nas respostas saem do seu PC para o provedor na nuvem.
        </p>
      )}
      {llm && (
        <p className="tabular-nums text-muted">
          Nesta conversa: {num(tokens[0], 0)} tokens de entrada, {num(tokens[1], 0)} de saída
          {status.active === 'anthropic' && ` · custo estimado US$ ${num(cost, 4)}`}
        </p>
      )}
    </section>
  );
}

function DebriefPanel({ accountId }: { accountId: string }) {
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const q = useQuery({
    queryKey: ['debrief', period, accountId],
    queryFn: () => fetchDebrief(period, accountId || undefined),
  });
  const d = q.data;
  const cur: Currency = d?.currency ?? 'BRL';
  return (
    <section className="rounded border border-line bg-panel" aria-labelledby="debrief-h">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h3 id="debrief-h" className="text-sm font-semibold">
          Debrief
        </h3>
        <div role="tablist" aria-label="Período" className="flex gap-1 text-xs">
          {(['day', 'week'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              onClick={() => setPeriod(p)}
              className={`rounded-[3px] px-2 py-0.5 ${period === p ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
            >
              {p === 'day' ? 'Dia' : 'Semana'}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-3 px-3 py-3 text-sm">
        {q.isPending ? (
          <p className="text-muted">Calculando…</p>
        ) : q.isError ? (
          <p className="text-down">Não foi possível montar o debrief: {q.error.message}</p>
        ) : !d || d.n === 0 ? (
          <p className="text-muted">
            Nenhum trade fechado no período. Opere em{' '}
            <a href="#/operar" className="text-brand underline">
              Operar
            </a>{' '}
            e volte aqui.
          </p>
        ) : null}
        {d && d.n === 0 && <MissedBlock m={d.missed} />}
        {d && d.n > 0 && (
          <>
            <p className="text-xs text-muted">{d.period}</p>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <dt className="text-muted">Resultado</dt>
                <dd
                  className={`text-base font-semibold tabular-nums ${toneClass(d.netAccountMinor)}`}
                >
                  {money(d.netAccountMinor, cur, true)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Em R</dt>
                <dd className={`text-base font-semibold tabular-nums ${toneClass(d.totalR)}`}>
                  {rMultiple(d.totalR)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Trades · acerto</dt>
                <dd className="tabular-nums">
                  {d.n} · {d.winRate === null ? '—' : pct(d.winRate, 0)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Aderência ao plano</dt>
                <dd className="tabular-nums">
                  {d.adherenceRate === null ? '—' : pct(d.adherenceRate, 0)}
                </dd>
              </div>
            </dl>
            <div>
              <h4 className="text-xs text-muted">3 erros mais caros</h4>
              {d.topErrors.length ? (
                <ol className="list-inside list-decimal space-y-1 text-xs">
                  {d.topErrors.map((e) => (
                    <li key={e.detector}>
                      <span className="font-medium">{e.label}</span>{' '}
                      <span className="text-muted">
                        ({e.count}×) {e.costKind === 'oportunidade' ? 'deixou de ganhar' : 'custou'}{' '}
                        {num(e.costR)}R / {money(e.costAccountMinor, cur)} ·{' '}
                      </span>
                      {e.tradeIds.map((t, i) => (
                        <a
                          key={`${t}-${i}`}
                          href={journalLink(e.journalIds[i] ?? '')}
                          className="mr-1 text-brand underline underline-offset-2"
                        >
                          {t}
                        </a>
                      ))}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-muted">Nenhum erro com custo detectado.</p>
              )}
            </div>
            {d.strength && (
              <p className="text-xs">
                <span className="text-up">Ponto forte: </span>
                {d.strength}
              </p>
            )}
            <p className="rounded border border-brand/40 px-2 py-1.5 text-xs">
              <span className="font-medium text-brand">Foco para amanhã: </span>
              {d.focus ?? 'manter o processo; repita o que funcionou.'}
            </p>
            <MissedBlock m={d.missed} />
          </>
        )}
      </div>
    </section>
  );
}

export function CoachPage() {
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState('');
  const journal = useJournal(accountId || undefined);
  const status = useQuery({ queryKey: ['coach-status'], queryFn: fetchCoachStatus });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [tokens, setTokens] = useState<[number, number]>([0, 0]);
  const [cost, setCost] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // rola só a conversa (não a página) até a última mensagem
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);
  useEffect(() => () => abort.current?.abort(), []);

  const lastTrade = journal.data?.at(-1)?.tradeId;
  const suggestions = [
    'Debrief do dia',
    ...(lastTrade
      ? [`Analise o ${lastTrade}`, `E se eu tivesse usado trailing no ${lastTrade}?`]
      : []),
    'Minhas estatísticas',
    'Como uso a boleta?',
  ];

  const update = (fn: (m: Msg) => Msg) =>
    setMsgs((ms) => ms.map((m, i) => (i === ms.length - 1 ? fn(m) : m)));

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const history = msgs
      .filter((m) => !m.pending && !m.error)
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.text }));
    setMsgs((ms) => [
      ...ms,
      { role: 'user', text: q },
      { role: 'assistant', text: '', pending: true, tools: [] },
    ]);
    setInput('');
    setBusy(true);
    const ac = new AbortController();
    abort.current = ac;
    try {
      await streamCoachChat(
        { question: q, history, ...(accountId ? { accountId } : {}) },
        (e) => {
          if (e.type === 'text') update((m) => ({ ...m, text: m.text + e.text }));
          else if (e.type === 'tool')
            update((m) => ({ ...m, tools: [...(m.tools ?? []), e.name] }));
          else if (e.type === 'final') {
            update((m) => ({
              ...m,
              text: e.text,
              pending: false,
              mode: e.mode,
              notice: e.notice,
              refs: e.refs,
            }));
            setTokens(([i, o]) => [i + e.usage.inputTokens, o + e.usage.outputTokens]);
            if (e.costUsd !== null) setCost((c) => c + e.costUsd!);
          } else if (e.type === 'error')
            update((m) => ({ ...m, pending: false, error: e.message }));
        },
        ac.signal,
      );
    } catch (err) {
      if (!ac.signal.aborted)
        update((m) => ({
          ...m,
          pending: false,
          error: err instanceof Error ? err.message : 'Falha na conexão.',
        }));
    } finally {
      update((m) =>
        m.pending ? { ...m, pending: false, error: m.error ?? 'Resposta interrompida.' } : m,
      );
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-[1400px] space-y-3 px-4 py-4 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Coach</h2>
          <p className="max-w-[70ch] text-sm text-muted">
            Fatos primeiro: os números vêm do motor (detectores, contexto e contrafactuais sobre o
            caminho real do preço). O coach só explica e ensina; não recomenda nada para o mercado
            real.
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

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <section
          className="flex min-h-[460px] flex-col rounded border border-line bg-panel"
          aria-label="Conversa com o coach"
        >
          <div
            ref={box}
            className="max-h-[60vh] flex-1 space-y-3 overflow-y-auto px-3 py-3 text-sm"
            aria-live="polite"
          >
            {msgs.length === 0 && (
              <p className="text-muted">
                Pergunte sobre seus trades, o dia ou a semana. Exemplos abaixo. Sem LLM configurado,
                as respostas vêm das regras, com os mesmos números.
              </p>
            )}
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <p key={i} className="ml-auto max-w-[85%] rounded bg-raised px-3 py-2">
                  {m.text}
                </p>
              ) : (
                <div key={i} className="max-w-[95%] space-y-1">
                  {m.tools && m.tools.length > 0 && (
                    <p className="text-xs text-muted">
                      Consultou: {[...new Set(m.tools)].join(', ')}
                    </p>
                  )}
                  {m.notice && (
                    <p className="rounded border border-warn/40 px-2 py-1 text-xs text-warn">
                      {m.notice}
                    </p>
                  )}
                  <div className="rounded border border-line bg-bg px-3 py-2">
                    {m.text ? (
                      <LinkedText text={m.text} refs={m.refs ?? []} />
                    ) : m.pending ? (
                      <span className="text-muted">Pensando…</span>
                    ) : null}
                    {m.error && <p className="text-xs text-down">{m.error}</p>}
                  </div>
                  {m.mode && <p className="text-[11px] text-muted">Fonte: {MODE_LABEL[m.mode]}</p>}
                </div>
              ),
            )}
          </div>
          <div className="space-y-2 border-t border-line px-3 py-2">
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  onClick={() => void ask(s)}
                  className="rounded-full border border-line px-2.5 py-0.5 text-xs hover:bg-raised disabled:opacity-40"
                >
                  {s}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(input);
              }}
            >
              <label htmlFor="coach-q" className="sr-only">
                Pergunta ao coach
              </label>
              <input
                id="coach-q"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={1000}
                autoComplete="off"
                placeholder="Ex.: o que errei no T3?"
                className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1.5 text-sm"
              />
              {busy ? (
                <button
                  type="button"
                  onClick={() => abort.current?.abort()}
                  className="rounded border border-line px-3 py-1.5 text-sm hover:bg-raised"
                >
                  Parar
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="rounded bg-brand px-3 py-1.5 text-sm font-medium text-bg disabled:opacity-40"
                >
                  Perguntar
                </button>
              )}
            </form>
          </div>
        </section>

        <div className="space-y-3">
          <StatusCard status={status.data} tokens={tokens} cost={cost} />
          <DebriefPanel accountId={accountId} />
        </div>
      </div>
    </main>
  );
}

type MissedDto = NonNullable<Awaited<ReturnType<typeof fetchDebrief>>['missed']>;

/** Setups do plano que apareceram sem ser operados, com o saldo inteiro (alvos e stops). */
function MissedBlock({ m }: { m: MissedDto | null }) {
  if (!m || !m.count) return null;
  const closed = m.hits + m.stops;
  return (
    <div>
      <h4 className="text-xs text-muted">Oportunidades não operadas</h4>
      <p className="text-xs">
        {m.count} setup(s) do seu plano apareceram sem você operar: {m.hits} bateram o alvo,{' '}
        {m.stops} pararam no stop{m.open ? `, ${m.open} ficaram em aberto` : ''}.
        {closed > 0 && (
          <>
            {' '}
            Operar todos teria dado{' '}
            <span className={`tabular-nums ${toneClass(m.netR)}`}>{rMultiple(m.netR)}</span> (sem
            custos).
          </>
        )}{' '}
        <span className="text-muted">
          Não é para pegar todos: confira se o critério estava claro na hora.
        </span>
      </p>
      <ul className="mt-1 space-y-0.5 text-xs tabular-nums">
        {m.signals.map((s) => (
          <li key={`${s.sessionId}-${s.setupId}-${s.direction}-${s.time}`}>
            {s.date.slice(8, 10)}/{s.date.slice(5, 7)} {s.time} · {s.symbol} · {s.name} (
            {s.direction === 'long' ? 'compra' : 'venda'}) em {num(s.trigger)}, stop {num(s.stop)},
            alvo {num(s.target)} →{' '}
            {s.outcome.result === 'aberto' ? (
              <span className="text-muted">em aberto</span>
            ) : (
              <span className={toneClass(s.outcome.r ?? 0)}>
                {s.outcome.result} às {s.outcome.time} ({rMultiple(s.outcome.r ?? 0)})
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
