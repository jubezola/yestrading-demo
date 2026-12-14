import { useEffect, useRef } from 'react';
import { dismissToast, useConnection } from '../lib/connection';
import { answerConfirm, useConfirm } from '../lib/confirm';

const TONE = {
  info: 'border-line',
  success: 'border-up',
  warn: 'border-warn',
  error: 'border-down',
} as const;

export function Toasts() {
  const toasts = useConnection((s) => s.toasts);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-[min(360px,calc(100vw-32px))] flex-col gap-2"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto flex items-start justify-between gap-3 rounded border-l-4 bg-raised px-3 py-2 text-sm shadow-lg ${TONE[t.tone]}`}
        >
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Fechar aviso"
            className="text-muted hover:text-text"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export function ConfirmDialog() {
  const text = useConfirm((s) => s.text);
  const ref = useRef<HTMLDialogElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (text) {
      ref.current?.showModal();
      okRef.current?.focus();
    } else ref.current?.close();
  }, [text]);
  return (
    <dialog
      ref={ref}
      onCancel={() => answerConfirm(false)}
      aria-labelledby="cf-h"
      className="m-auto w-[min(420px,calc(100vw-32px))] rounded border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      <h2 id="cf-h" className="border-b border-line px-4 py-2.5 text-sm font-semibold">
        Confirmar
      </h2>
      <p className="px-4 py-3 text-sm">{text}</p>
      <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">
        <button
          type="button"
          onClick={() => answerConfirm(false)}
          className="rounded border border-line px-3 py-1.5 text-sm"
        >
          Voltar
        </button>
        <button
          ref={okRef}
          type="button"
          onClick={() => answerConfirm(true)}
          className="rounded bg-brand px-3 py-1.5 text-sm font-semibold text-bg"
        >
          Confirmar
        </button>
      </div>
    </dialog>
  );
}
