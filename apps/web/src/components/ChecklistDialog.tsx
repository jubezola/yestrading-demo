import { useEffect, useRef, useState } from 'react';
import {
  EMOTIONS,
  EMOTION_LABELS,
  PLAYBOOK,
  checklistSchema,
  type Emotion,
  type SetupId,
} from '@yestrading/shared';
import { checkEntry, type EntryContext } from '@yestrading/coach';
import type { StackVerdict } from '@yestrading/engine';
import { useQuery } from '@tanstack/react-query';
import { answerChecklist, useChecklistDialog } from '../lib/checklist';
import { emotionAllowed, fetchPrivacy } from '../lib/api';

/** Checklist pré-trade (modo disciplina): setup, motivo, confiança, estado emocional e regras do plano. */
export function ChecklistDialog() {
  const { ctx, summary, seq } = useChecklistDialog();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (ctx) ref.current?.showModal();
    else ref.current?.close();
  }, [ctx]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        answerChecklist(null);
      }}
      aria-labelledby="ck-h"
      className="m-auto w-[min(640px,calc(100vw-32px))] rounded border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {ctx && <ChecklistForm key={seq} ctx={ctx} summary={summary} />}
    </dialog>
  );
}

function ChecklistForm({
  ctx,
  summary,
}: {
  ctx: NonNullable<ReturnType<typeof useChecklistDialog.getState>['ctx']>;
  summary: string;
}) {
  const [setupId, setSetupId] = useState<SetupId | ''>('');
  const [reason, setReason] = useState('');
  const [confidence, setConfidence] = useState(0);
  const [emotion, setEmotion] = useState<Emotion | ''>('');
  // SaaS sem consentimento do registro emocional: a pergunta não aparece e nada é guardado
  const privacy = useQuery({ queryKey: ['privacy'], queryFn: fetchPrivacy, staleTime: 60_000 });
  const askEmotion = emotionAllowed(privacy.data);

  const draft =
    setupId && (emotion || !askEmotion) && confidence
      ? {
          setupId,
          reason: reason.trim(),
          confidence,
          emotion: askEmotion && emotion ? emotion : null,
        }
      : null;
  const valid = draft ? checklistSchema.safeParse(draft).success : false;
  const items = checkEntry({
    ...ctx,
    checklist: valid ? checklistSchema.parse(draft) : null,
  }).filter((i) => i.id !== 'checklist_missing');
  const failing = items.filter((i) => !i.ok);
  const setup = PLAYBOOK.find((s) => s.id === setupId);
  const allowed = PLAYBOOK.filter((s) => ctx.plan.setups.includes(s.id));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) answerChecklist(checklistSchema.parse(draft));
      }}
    >
      <header className="border-b border-line px-4 py-3">
        <h2 id="ck-h" className="text-lg font-semibold">
          Checklist pré-trade
        </h2>
        <p className="text-sm text-muted">{summary}</p>
      </header>
      <div className="grid max-h-[70vh] gap-4 overflow-y-auto px-4 py-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="space-y-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">Setup do playbook</span>
            <select
              value={setupId}
              onChange={(e) => setSetupId(e.target.value as SetupId)}
              className="rounded border border-line bg-bg px-2 py-1.5"
              required
            >
              <option value="">Escolha o setup</option>
              {allowed.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {setup && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded bg-raised px-2.5 py-2 text-xs">
              <dt className="text-muted">Entrada</dt>
              <dd>{setup.entry}</dd>
              <dt className="text-muted">Stop</dt>
              <dd>{setup.stop}</dd>
              <dt className="text-muted">Invalida</dt>
              <dd>{setup.invalidation}</dd>
            </dl>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">Motivo da entrada</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={280}
              rows={2}
              placeholder="O que você viu no gráfico que cumpre o setup?"
              className="rounded border border-line bg-bg px-2 py-1.5"
              required
            />
          </label>
          <fieldset>
            <legend className="mb-1 text-xs text-muted">Confiança</legend>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <label
                  key={n}
                  className={`cursor-pointer rounded border px-3 py-1 ${confidence === n ? 'border-brand text-text' : 'border-line text-muted'}`}
                >
                  <input
                    type="radio"
                    name="confidence"
                    value={n}
                    checked={confidence === n}
                    onChange={() => setConfidence(n)}
                    className="sr-only"
                  />
                  {n}
                </label>
              ))}
            </div>
          </fieldset>
          {askEmotion && (
            <fieldset>
              <legend className="mb-1 text-xs text-muted">Como você está agora?</legend>
              <div className="flex flex-wrap gap-1">
                {EMOTIONS.map((e) => (
                  <label
                    key={e}
                    className={`cursor-pointer rounded border px-2.5 py-1 ${emotion === e ? 'border-brand text-text' : 'border-line text-muted'}`}
                  >
                    <input
                      type="radio"
                      name="emotion"
                      value={e}
                      checked={emotion === e}
                      onChange={() => setEmotion(e)}
                      className="sr-only"
                    />
                    {EMOTION_LABELS[e]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>
        <div>
          <StackLine stack={ctx.stack} />
          <h3 className="mb-1 text-xs text-muted">Regras do plano</h3>
          <ul className="space-y-1">
            {items.map((i) => (
              <li key={i.id} className="flex gap-2">
                <span aria-hidden className={i.ok ? 'text-up' : 'text-down'}>
                  {i.ok ? '✓' : '✗'}
                </span>
                <span>
                  <span className="sr-only">{i.ok ? 'Cumpre: ' : 'Não cumpre: '}</span>
                  {i.label}
                  {i.detail && <span className="block text-xs text-muted">{i.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
          {failing.length > 0 && (
            <p className="mt-3 rounded border border-warn/60 px-2.5 py-2 text-xs">
              Esta entrada fere {failing.length === 1 ? '1 regra' : `${failing.length} regras`} do
              seu plano. Se enviar, o trade fica marcado como fora do plano no diário.
            </p>
          )}
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
        <button
          type="button"
          onClick={() => answerChecklist(null)}
          className="rounded border border-line px-3 py-1.5 text-sm"
        >
          Voltar sem enviar
        </button>
        <button
          type="submit"
          disabled={!valid}
          className="rounded bg-brand px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-40"
        >
          {failing.length ? 'Enviar mesmo fora do plano' : 'Enviar ordem'}
        </button>
      </footer>
    </form>
  );
}

const MARK = { alta: '▲', baixa: '▼', lateral: '▬' } as const;

/** Resumo do stack de tempos no momento do checklist: a decisão não sai de um tempo só. */
function StackLine({ stack }: { stack: EntryContext['stack'] }) {
  if (!stack || !('readings' in stack)) return null;
  const v = stack as StackVerdict;
  return (
    <div className="mb-3 rounded bg-raised px-2.5 py-2 text-xs">
      <h3 className="mb-1 text-muted">Stack de tempos</h3>
      <p className="flex flex-wrap gap-x-3">
        {v.readings.map((r) => (
          <span
            key={r.tf}
            className={
              r.trend === 'alta' ? 'text-up' : r.trend === 'baixa' ? 'text-down' : 'text-muted'
            }
          >
            {r.tf} <span aria-hidden>{r.trend ? MARK[r.trend] : '?'}</span>
            <span className="sr-only">{r.trend ?? 'sem dados'}</span>
          </span>
        ))}
      </p>
      <p className="mt-1 font-semibold">{v.title}</p>
    </div>
  );
}
