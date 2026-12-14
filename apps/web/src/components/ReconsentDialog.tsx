import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthState } from '../lib/auth';

const DOCS = {
  terms: { label: 'Termos de uso', href: '#/termos' },
  privacy: { label: 'Política de privacidade', href: '#/privacidade' },
  risk: { label: 'Aviso de risco', href: '#/risco' },
} as const;

/** SaaS: um texto legal mudou de versão desde o último aceite; pede o aceite da versão nova. */
export function ReconsentDialog({ auth }: { auth: AuthState }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = auth.reconsent;
  const open = auth.saas && !!auth.user && pending.length > 0;

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  async function accept() {
    const res = await fetch('/api/privacy/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yes-client': '1' },
      body: '{}',
    });
    if (!res.ok) {
      setError(`Erro ${res.status}`);
      return;
    }
    await qc.invalidateQueries({ queryKey: ['auth'] });
    await qc.invalidateQueries({ queryKey: ['privacy'] });
  }

  return (
    <dialog
      ref={ref}
      onCancel={(e) => e.preventDefault()}
      aria-labelledby="rc-h"
      className="m-auto w-[min(520px,calc(100vw-32px))] rounded border border-line bg-panel p-4 text-sm text-text backdrop:bg-black/60"
    >
      <h2 id="rc-h" className="text-base font-semibold">
        Documentos atualizados
      </h2>
      <p className="mt-2">
        Mudamos os textos abaixo. Leia as versões novas para continuar usando o YeStrading:
      </p>
      <ul className="mt-2 list-disc pl-5">
        {pending.map((k) => (
          <li key={k}>
            <a
              href={DOCS[k].href}
              target="_blank"
              rel="noreferrer"
              className="text-brand underline"
            >
              {DOCS[k].label}
            </a>
          </li>
        ))}
      </ul>
      <label className="mt-3 flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
        />
        <span>Li e aceito as versões novas.</span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-down">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          disabled={!checked}
          onClick={() => void accept()}
          className="rounded bg-brand px-4 py-1.5 font-semibold text-bg disabled:opacity-40"
        >
          Continuar
        </button>
      </div>
    </dialog>
  );
}
