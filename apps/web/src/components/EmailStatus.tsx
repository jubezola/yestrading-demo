import { useState } from 'react';
import { resendVerification, type AuthState } from '../lib/auth';

/** SaaS: e-mail da conta e, se ainda não confirmado, o reenvio do link. */
export function EmailStatus({ auth }: { auth: AuthState }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const u = auth.user;
  if (!auth.saas || !u?.email) return null;
  return (
    <p className="text-sm">
      E-mail: {u.email}{' '}
      {u.emailVerified ? (
        <span className="text-muted">(confirmado)</span>
      ) : (
        <>
          <span className="text-warn">(não confirmado)</span>
          {auth.mail && (
            <>
              {' '}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  resendVerification()
                    .then(() => setMsg(`Enviamos um link novo para ${u.email}.`))
                    .catch((e: unknown) =>
                      setMsg(e instanceof Error ? e.message : 'Falha ao enviar.'),
                    )
                    .finally(() => setBusy(false));
                }}
                className="rounded border border-line px-2 py-0.5 text-xs hover:bg-raised disabled:opacity-40"
              >
                Reenviar link de confirmação
              </button>
            </>
          )}
        </>
      )}
      {msg && (
        <span role="status" className="ml-2 text-xs text-muted">
          {msg}
        </span>
      )}
    </p>
  );
}
