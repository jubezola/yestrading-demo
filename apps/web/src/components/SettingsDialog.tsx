import { useEffect, useRef, useState } from 'react';
import { userSettingsSchema, type UserSettings } from '@yestrading/shared';
import { pushToast } from '../lib/connection';
import { useSettings } from '../lib/settings';

const HOTKEYS = [
  ['buy', 'Comprar (bracket da boleta, a mercado)'],
  ['sell', 'Vender (bracket da boleta, a mercado)'],
  ['flatten', 'Zerar posição'],
  ['cancelAll', 'Cancelar todas as ordens'],
] as const;

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { settings, save } = useSettings();
  const [draft, setDraft] = useState<UserSettings>(settings);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit() {
    const parsed = userSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      setError('Algum atalho está inválido.');
      return;
    }
    const keys = Object.values(parsed.data.hotkeys);
    if (new Set(keys).size !== keys.length) {
      setError('Cada atalho precisa de uma tecla diferente.');
      return;
    }
    try {
      await save(parsed.data);
      pushToast({ kind: 'risk', tone: 'success', text: 'Configurações salvas.' });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar.');
    }
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="set-h"
      className="m-auto w-[min(480px,calc(100vw-32px))] rounded border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <header className="border-b border-line px-4 py-3">
          <h2 id="set-h" className="text-lg font-semibold">
            Configurações
          </h2>
        </header>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-4 py-3 text-sm">
          <p className="text-muted">
            Risco por trade, limites de perda e regras de disciplina ficam no{' '}
            <a href="#/plano" onClick={onClose} className="text-brand underline">
              Plano
            </a>
            .
          </p>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs text-muted">Execução</legend>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.confirmOrders}
                onChange={(e) => setDraft({ ...draft, confirmOrders: e.target.checked })}
              />
              Confirmar antes de enviar ordens
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.sounds}
                onChange={(e) => setDraft({ ...draft, sounds: e.target.checked })}
              />
              Som nas execuções
            </label>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs text-muted">Atalhos de teclado (uma tecla)</legend>
            {HOTKEYS.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3">
                <span>{label}</span>
                <input
                  value={draft.hotkeys[k]}
                  maxLength={1}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      hotkeys: { ...draft.hotkeys, [k]: e.target.value.toLowerCase() },
                    })
                  }
                  className="w-12 rounded border border-line bg-bg px-2 py-1 text-center"
                />
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-down">
              {error}
            </p>
          )}
        </div>
        <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-line px-3 py-1.5 text-sm"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="rounded bg-brand px-3 py-1.5 text-sm font-semibold text-bg"
          >
            Salvar configurações
          </button>
        </footer>
      </form>
    </dialog>
  );
}
