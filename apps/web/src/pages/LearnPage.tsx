import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchCards,
  fetchCurriculum,
  reviewCardApi,
  startDrill,
  submitQuiz,
  syncCards,
  type ModuleView,
  type QuizResult,
} from '../lib/api';
import { pushToast } from '../lib/connection';
import { getLocale } from '../lib/i18n';

const fail = (e: unknown) =>
  pushToast({
    kind: 'reject',
    tone: 'error',
    text: e instanceof Error ? e.message : 'Falha na operação.',
  });

const GRADES: Array<[number, string]> = [
  [1, 'Errei'],
  [3, 'Difícil'],
  [4, 'Bom'],
  [5, 'Fácil'],
];

function Flashcards() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cards'], queryFn: fetchCards });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const card = q.data?.due[0];

  async function generate() {
    setBusy(true);
    try {
      const r = await syncCards();
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: r.created
          ? `${r.created} cartão(ões) novo(s) a partir dos seus erros.`
          : 'Cartões atualizados com os exemplos mais recentes.',
      });
      await qc.invalidateQueries({ queryKey: ['cards'] });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function grade(g: number) {
    if (!card) return;
    setBusy(true);
    try {
      await reviewCardApi(card.id, g);
      setShown(false);
      await qc.invalidateQueries({ queryKey: ['cards'] });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded border border-line bg-panel" aria-labelledby="cards-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-3 py-2">
        <h3 id="cards-h" className="text-sm font-semibold">
          Flashcards
        </h3>
        <button
          type="button"
          disabled={busy}
          onClick={() => void generate()}
          className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised disabled:opacity-40"
        >
          Gerar cartões dos meus erros
        </button>
      </div>
      <div className="space-y-3 px-3 py-3 text-sm">
        <p className="text-xs text-muted">
          Os cartões nascem dos erros do seu diário (um por tipo, com o exemplo mais recente) e das
          perguntas que você errou nos quizzes. Repetição espaçada: o que você erra volta amanhã; o
          que acerta volta cada vez mais tarde.
        </p>
        {q.isPending ? (
          <p className="text-muted">Carregando…</p>
        ) : q.isError || !q.data ? (
          <p className="text-down">Não foi possível carregar os cartões.</p>
        ) : !card ? (
          <p className="text-muted">
            {q.data.total
              ? `Nada para revisar agora (${q.data.total} cartões no total${q.data.nextDue ? `; próxima revisão em ${new Date(q.data.nextDue).toLocaleString(getLocale())}` : ''}).`
              : 'Nenhum cartão ainda. Gere a partir dos seus erros ou faça um quiz.'}
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted">
              {q.data.due.length} para revisar · origem:{' '}
              {card.source === 'erro' ? 'seu diário' : 'quiz'}
            </p>
            <p className="rounded border border-line bg-bg px-3 py-3">{card.front}</p>
            {shown ? (
              <>
                <p className="rounded border border-brand/40 px-3 py-3">{card.back}</p>
                <div role="group" aria-label="Como foi?" className="flex flex-wrap gap-2">
                  {GRADES.map(([g, label]) => (
                    <button
                      key={g}
                      type="button"
                      disabled={busy}
                      onClick={() => void grade(g)}
                      className="rounded border border-line px-3 py-1 text-xs hover:bg-raised disabled:opacity-40"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setShown(true)}
                className="rounded bg-brand px-3 py-1 text-xs font-semibold text-bg"
              >
                Mostrar resposta
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ModuleDetail({ mod, onDone }: { mod: ModuleView; onDone: () => void }) {
  const qc = useQueryClient();
  const [answers, setAnswers] = useState<Array<number | undefined>>([]);
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const r = await submitQuiz(
        mod.id,
        answers.map((a) => a ?? 9),
      );
      setResult(r);
      await qc.invalidateQueries({ queryKey: ['curriculum'] });
      await qc.invalidateQueries({ queryKey: ['cards'] });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function exercise() {
    const ex = mod.exercise;
    if (ex.kind === 'drill') {
      try {
        await startDrill(ex.drillId);
        await qc.invalidateQueries({ queryKey: ['training'] });
        location.hash = '#/treino';
      } catch (e) {
        fail(e);
      }
    } else
      location.hash = ex.kind === 'scenario' ? `#/operar?scenario=${ex.scenario}` : `#/${ex.route}`;
  }

  return (
    <article className="space-y-4" aria-labelledby={`mod-${mod.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`mod-${mod.id}`} className="text-lg font-semibold">
          {mod.title}
        </h3>
        <button type="button" onClick={onDone} className="text-xs text-muted underline">
          Voltar aos módulos
        </button>
      </div>
      {mod.lessons.map((l) => (
        <section key={l.id} className="space-y-2">
          <h4 className="font-medium">{l.title}</h4>
          {l.paragraphs.map((p, i) => (
            <p key={i} className="max-w-[75ch] text-sm leading-relaxed">
              {p}
            </p>
          ))}
        </section>
      ))}
      <section className="space-y-2 rounded border border-line bg-bg px-3 py-3">
        <h4 className="font-medium">Exercício no simulador</h4>
        <p className="text-sm">{mod.exercise.text}</p>
        <button
          type="button"
          onClick={() => void exercise()}
          className="rounded border border-line px-3 py-1 text-xs hover:bg-raised"
        >
          {mod.exercise.kind === 'drill'
            ? 'Iniciar o drill'
            : mod.exercise.kind === 'scenario'
              ? 'Abrir o cenário'
              : 'Abrir a página'}
        </button>
      </section>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h4 className="font-medium">Quiz</h4>
        {mod.quiz.map((q, i) => {
          const rev = result?.review[i];
          return (
            <fieldset key={q.id} className="space-y-1 text-sm">
              <legend className="font-medium">
                {i + 1}. {q.q}
              </legend>
              {q.options.map((o, j) => (
                <label
                  key={o}
                  className={`flex items-center gap-2 ${rev && j === rev.answer ? 'text-up' : rev && j === rev.chosen && !rev.ok ? 'text-down' : ''}`}
                >
                  <input
                    type="radio"
                    name={`${mod.id}-${q.id}`}
                    checked={answers[i] === j}
                    disabled={!!result}
                    onChange={() => setAnswers((a) => Object.assign([...a], { [i]: j }))}
                  />
                  {o}
                </label>
              ))}
              {rev && <p className="text-xs text-muted">{rev.explain}</p>}
            </fieldset>
          );
        })}
        {result ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className={result.passed ? 'text-up' : 'text-warn'}>
              {result.correct} de {result.total} —{' '}
              {result.passed ? 'módulo concluído' : 'faltou pouco: revise e tente de novo'}
              {result.newCards
                ? ` · ${result.newCards} pergunta(s) errada(s) viraram flashcard`
                : ''}
            </p>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setAnswers([]);
              }}
              className="rounded border border-line px-3 py-1 text-xs hover:bg-raised"
            >
              Refazer
            </button>
          </div>
        ) : (
          <button
            type="submit"
            disabled={busy || mod.quiz.some((_, i) => answers[i] === undefined)}
            className="rounded bg-brand px-3 py-1.5 text-xs font-semibold text-bg disabled:opacity-40"
          >
            Corrigir
          </button>
        )}
      </form>
    </article>
  );
}

export function LearnPage() {
  const q = useQuery({ queryKey: ['curriculum'], queryFn: fetchCurriculum });
  const [open, setOpen] = useState<string | null>(null);
  const mod = q.data?.find((m) => m.id === open);
  return (
    <main className="mx-auto max-w-[1400px] space-y-3 px-4 py-4 lg:px-6">
      <div>
        <h2 className="text-xl font-semibold">Aprender</h2>
        <p className="max-w-[80ch] text-sm text-muted">
          Currículo baseado no guia do projeto (edição de novembro de 2026): material educativo, não
          aconselhamento. Confirme números e regras nas fontes oficiais.
        </p>
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <section className="rounded border border-line bg-panel px-3 py-3" aria-label="Currículo">
          {q.isPending ? (
            <p className="text-sm text-muted">Carregando…</p>
          ) : q.isError || !q.data ? (
            <p className="text-sm text-down">Não foi possível carregar o currículo.</p>
          ) : mod ? (
            <ModuleDetail key={mod.id} mod={mod} onDone={() => setOpen(null)} />
          ) : (
            <ol className="grid gap-2 sm:grid-cols-2">
              {q.data.map((m, i) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(m.id)}
                    className="h-full w-full rounded border border-line bg-bg px-3 py-2 text-left hover:bg-raised"
                  >
                    <span className="text-xs text-muted">Módulo {i + 1}</span>
                    <span className="block font-medium">
                      {m.progress?.passedAt ? <span className="text-up">✓ </span> : null}
                      {m.title}
                    </span>
                    <span className="block text-xs text-muted">{m.summary}</span>
                    <span className="block text-xs tabular-nums text-muted">
                      {m.progress
                        ? `Quiz: melhor ${m.progress.best}/${m.progress.total} em ${m.progress.attempts} tentativa(s)`
                        : 'Quiz ainda não feito'}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
        <Flashcards />
      </div>
    </main>
  );
}
