import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { forgotPassword, resetPassword, verifyEmail } from '../lib/auth';
import { hashParam, type MailRouteId } from '../lib/router';

/** Páginas abertas pelos links do e-mail (e o pedido de "esqueci a senha"). Sem login. */
export function MailLinkPage({ page }: { page: MailRouteId }) {
  // um link novo pode chegar com a página já aberta (só o token muda): remonta o formulário
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return (
    <main className="mx-auto max-w-[420px] px-4 py-10 text-sm">
      {page === 'verificar' ? <Verify key={hash} /> : <Reset key={hash} />}
      <p className="mt-6 text-xs text-muted">
        <a href="#/operar" className="underline hover:text-text">
          Voltar ao YeStrading
        </a>
      </p>
    </main>
  );
}

function Verify() {
  const qc = useQueryClient();
  const token = hashParam('token');
  const [state, setState] = useState<'busy' | 'ok' | string>(token ? 'busy' : 'Link incompleto.');
  const sent = useRef(false);
  useEffect(() => {
    // o link é de uso único: uma chamada só, mesmo no modo estrito do React
    if (sent.current || !token) return;
    sent.current = true;
    verifyEmail(token)
      .then(() => {
        setState('ok');
        void qc.invalidateQueries({ queryKey: ['auth'] });
      })
      .catch((e: unknown) => setState(e instanceof Error ? e.message : 'Falha ao confirmar.'));
  }, [token, qc]);
  return (
    <>
      <h2 className="text-xl font-semibold">Confirmar e-mail</h2>
      {state === 'busy' ? (
        <p className="mt-3 text-muted">Confirmando…</p>
      ) : state === 'ok' ? (
        <p role="status" className="mt-3">
          E-mail confirmado. Obrigado!
        </p>
      ) : (
        <p role="alert" className="mt-3 text-down">
          {state}
        </p>
      )}
    </>
  );
}

function Reset() {
  const token = hashParam('token');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = 'rounded border border-line bg-bg px-2 py-1.5';

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (token) await resetPassword(token, password);
      else await forgotPassword(email);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2 className="text-xl font-semibold">{token ? 'Nova senha' : 'Esqueci a senha'}</h2>
      {done ? (
        <p role="status" className="mt-3">
          {token ? (
            <>
              Senha alterada. As sessões abertas foram encerradas.{' '}
              <a href="#/operar" className="text-brand underline">
                Entrar
              </a>
            </>
          ) : (
            'Se houver uma conta com esse e-mail, enviamos um link para redefinir a senha (vale por 1 hora). Confira também a caixa de spam.'
          )}
        </p>
      ) : (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {token ? (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">Nova senha (mínimo 8 caracteres)</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                className={field}
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">E-mail da conta</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className={field}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-down">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded bg-brand px-4 py-2 font-semibold text-bg disabled:opacity-40"
          >
            {token ? 'Salvar a nova senha' : 'Enviar link'}
          </button>
        </form>
      )}
    </>
  );
}
