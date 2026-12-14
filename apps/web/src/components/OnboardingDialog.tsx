import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSetup } from '@yestrading/shared';
import {
  completeOnboarding,
  fetchTraining,
  gradeOnboarding,
  type OnboardingResult,
} from '../lib/api';
import { usePlan } from '../lib/plan';
import { pushToast } from '../lib/connection';
import { num } from '../lib/format';

const TOUR: Array<{ route: string; title: string; text: string }> = [
  {
    route: 'operar',
    title: 'Operar',
    text: 'Abra um pregão simulado (modo Treino ou Prova, com cenário). Toda entrada sai como bracket, com o tamanho calculado pelo seu risco.',
  },
  {
    route: 'diario',
    title: 'Diário',
    text: 'Cada trade fechado entra aqui com checklist, aderência ao plano, imagens e a análise do coach.',
  },
  {
    route: 'metricas',
    title: 'Métricas',
    text: 'Expectativa com IC95%, drawdown e significância: com menos de 30 trades, ainda não dá para saber.',
  },
  {
    route: 'coach',
    title: 'Coach',
    text: 'Pergunte sobre seus trades. Os números vêm do motor; o coach nunca recomenda nada para o mercado real.',
  },
  {
    route: 'treino',
    title: 'Treino',
    text: 'Drills, cenários, desafio de mesa proprietária (simulado e sem taxa), desafio sincronizado e conquistas por disciplina.',
  },
  {
    route: 'aprender',
    title: 'Aprender',
    text: 'Currículo com quizzes e flashcards gerados a partir dos seus próprios erros.',
  },
  {
    route: 'prontidao',
    title: 'Prontidão',
    text: 'O semáforo mostra se os seus números atingem o mínimo para pensar em conta real. Nunca promete nada.',
  },
];

/** Primeiro acesso: quiz de nível → plano inicial (revisado pelo usuário) → tour. */
export function OnboardingDialog() {
  const qc = useQueryClient();
  const training = useQuery({ queryKey: ['training'], queryFn: fetchTraining });
  const { plan, save } = usePlan();
  const [step, setStep] = useState<'quiz' | 'plan' | 'tour'>('quiz');
  const [answers, setAnswers] = useState<Array<number | null>>([]);
  const [result, setResult] = useState<OnboardingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const open = training.data !== undefined && !training.data.onboarding.done;

  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
  }, [open]);

  if (!open || !training.data) return null;
  const quiz = training.data.levelQuiz;

  async function finish() {
    setBusy(true);
    try {
      await completeOnboarding();
      ref.current?.close();
      await qc.invalidateQueries({ queryKey: ['training'] });
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao salvar.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function grade() {
    setBusy(true);
    try {
      setResult(await gradeOnboarding(answers.map((a) => a ?? 9)));
      setStep('plan');
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao corrigir.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function acceptProposal() {
    if (!result) return;
    setBusy(true);
    try {
      await save(result.plan);
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: 'Plano inicial salvo. Ajuste quando quiser na página Plano.',
      });
      setStep('tour');
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao salvar o plano.',
      });
    } finally {
      setBusy(false);
    }
  }

  const p = result?.plan;
  return (
    <dialog
      ref={ref}
      onCancel={(e) => e.preventDefault()}
      aria-labelledby="onb-h"
      className="m-auto max-h-[90vh] w-[min(640px,calc(100vw-32px))] overflow-y-auto rounded border border-line bg-panel p-0 text-text backdrop:bg-black/70"
    >
      <header className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-3">
        <h2 id="onb-h" className="text-lg font-semibold">
          {step === 'quiz'
            ? 'Boas-vindas: qual é o seu nível?'
            : step === 'plan'
              ? 'Seu plano inicial'
              : 'Onde fica cada coisa'}
        </h2>
        <span className="text-xs text-muted">
          Passo {step === 'quiz' ? 1 : step === 'plan' ? 2 : 3} de 3
        </span>
      </header>

      {step === 'quiz' && (
        <form
          className="space-y-4 px-4 py-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void grade();
          }}
        >
          <p className="text-muted">
            Seis perguntas rápidas para sugerir um plano inicial. Não vale nota: é só para calibrar
            o risco e os setups.
          </p>
          {quiz.map((q, i) => (
            <fieldset key={q.id} className="space-y-1">
              <legend className="font-medium">
                {i + 1}. {q.q}
              </legend>
              {q.options.map((o, j) => (
                <label key={o} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={q.id}
                    checked={answers[i] === j}
                    onChange={() => setAnswers((a) => Object.assign([...a], { [i]: j }))}
                  />
                  {o}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void finish()}
              className="text-sm text-muted underline"
            >
              Pular a introdução
            </button>
            <button
              type="submit"
              disabled={
                busy || quiz.some((_, i) => answers[i] === undefined || answers[i] === null)
              }
              className="rounded bg-brand px-4 py-1.5 text-sm font-semibold text-bg disabled:opacity-40"
            >
              Ver meu resultado
            </button>
          </div>
        </form>
      )}

      {step === 'plan' && result && p && (
        <div className="space-y-3 px-4 py-4 text-sm">
          <p>
            Você acertou <strong>{result.correct}</strong> de {result.total}: nível{' '}
            <strong>{result.level}</strong>.
          </p>
          <ul className="space-y-1 text-xs">
            {result.review
              .filter((r) => !r.ok)
              .map((r) => (
                <li key={r.id}>
                  <span className="text-down">✗</span> {r.q}{' '}
                  <span className="text-muted">{r.explain}</span>
                </li>
              ))}
          </ul>
          <section className="rounded border border-line bg-bg px-3 py-2">
            <h3 className="mb-1 font-medium">Plano sugerido</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
              <dt className="text-muted">Risco por trade</dt>
              <dd>{num(p.riskPerTradePct * 100)}% do patrimônio</dd>
              <dt className="text-muted">R:R mínimo</dt>
              <dd>{num(p.minRR)}</dd>
              <dt className="text-muted">Setups</dt>
              <dd>{p.setups.map((s) => getSetup(s)?.name ?? s).join(', ')}</dd>
              <dt className="text-muted">Perda diária</dt>
              <dd>
                {p.maxDailyLossR !== null ? `${num(p.maxDailyLossR)}R` : '—'}
                {p.maxDailyLossPct !== null ? ` ou ${num(p.maxDailyLossPct * 100)}%` : ''}
              </dd>
              <dt className="text-muted">Trades por dia</dt>
              <dd>{p.maxTradesPerDay ?? 'sem limite'}</dd>
              <dt className="text-muted">Pausa</dt>
              <dd>
                {p.pauseAfterConsecutiveLosses !== null
                  ? `${p.pauseMinutes} min depois de ${p.pauseAfterConsecutiveLosses} perdas seguidas`
                  : '—'}
              </dd>
            </dl>
          </section>
          {plan && plan.name !== 'Meu plano' && (
            <p className="text-xs text-warn">
              Você já tem o plano “{plan.name}”: usar o sugerido substitui as regras dele.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => setStep('tour')}
              className="rounded border border-line px-3 py-1.5 text-sm hover:bg-raised"
            >
              Manter meu plano atual
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void acceptProposal()}
              className="rounded bg-brand px-4 py-1.5 text-sm font-semibold text-bg disabled:opacity-40"
            >
              Usar este plano
            </button>
          </div>
        </div>
      )}

      {step === 'tour' && (
        <div className="space-y-3 px-4 py-4 text-sm">
          <ol className="space-y-2">
            {TOUR.map((t, i) => (
              <li key={t.route} className="flex gap-3">
                <span className="tabular-nums text-muted">{i + 1}.</span>
                <span>
                  <strong>{t.title}</strong> <span className="text-muted">— {t.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">
            Lembrete honesto: a grande maioria de quem faz day trade com dinheiro real perde. Aqui
            você treina processo, risco e disciplina com dinheiro fictício.
          </p>
          <div className="flex justify-end border-t border-line pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void finish()}
              className="rounded bg-brand px-4 py-1.5 text-sm font-semibold text-bg disabled:opacity-40"
            >
              {busy ? 'Salvando…' : 'Começar'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
