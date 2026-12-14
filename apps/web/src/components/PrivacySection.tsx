import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConsentKind } from '@yestrading/shared';
import { deleteAccount, fetchPrivacy, setConsent } from '../lib/api';
import { askConfirm } from '../lib/confirm';
import { pushToast } from '../lib/connection';
import { getLocale } from '../lib/i18n';

const LABELS: Record<ConsentKind, string> = {
  terms: 'Termos de uso',
  privacy: 'Política de privacidade',
  risk: 'Aviso de risco',
  emotional_data: 'Registro do estado emocional nos trades',
  llm_external: 'Coach com IA externa (Anthropic)',
};

/** Privacidade no SaaS (LGPD/RGPD): aceites, consentimentos opcionais e exclusão da conta. */
export function PrivacySection() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['privacy'], queryFn: fetchPrivacy });
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!q.data?.saas) return null;
  const state = (k: ConsentKind) => q.data.consents.find((c) => c.kind === k);
  const when = (at: number) =>
    new Date(at).toLocaleDateString(getLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

  async function toggle(kind: 'emotional_data' | 'llm_external', granted: boolean) {
    if (!granted && kind === 'emotional_data') {
      const ok = await askConfirm(
        'Retirar o consentimento? O estado emocional já registrado no diário e nos checklists será apagado.',
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await setConsent(kind, granted);
      await qc.invalidateQueries({ queryKey: ['privacy'] });
      await qc.invalidateQueries({ queryKey: ['journal'] });
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: granted
          ? 'Consentimento registrado.'
          : r.erased
            ? `Consentimento retirado; ${r.erased} registro(s) apagado(s).`
            : 'Consentimento retirado.',
      });
    } catch (e) {
      pushToast({
        kind: 'risk',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao salvar.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError(null);
    setBusy(true);
    try {
      await deleteAccount(password);
      qc.clear();
      location.hash = '#/operar';
      location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir.');
      setBusy(false);
    }
  }

  const field = 'rounded border border-line bg-bg px-2 py-1.5';
  return (
    <section className="rounded border border-line bg-panel" aria-label="Privacidade">
      <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">Privacidade</h3>
      <div className="space-y-4 px-3 py-3 text-sm">
        <div>
          <h4 className="text-xs text-muted">Aceites</h4>
          <ul className="mt-1 space-y-0.5">
            {(['terms', 'privacy', 'risk'] as const).map((k) => {
              const c = state(k);
              return (
                <li key={k}>
                  <a
                    href={`#/${k === 'terms' ? 'termos' : k === 'privacy' ? 'privacidade' : 'risco'}`}
                    className="text-brand underline"
                  >
                    {LABELS[k]}
                  </a>
                  {c?.granted
                    ? ` aceito em ${when(c.at)} (versão de ${c.version})`
                    : ' ainda não aceito'}
                </li>
              );
            })}
          </ul>
        </div>
        <fieldset>
          <legend className="text-xs text-muted">Consentimentos opcionais</legend>
          {(['emotional_data', 'llm_external'] as const).map((k) => {
            const c = state(k);
            return (
              <label key={k} className="mt-1 flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={!!c?.granted}
                  disabled={busy}
                  onChange={(e) => void toggle(k, e.target.checked)}
                />
                <span>
                  {LABELS[k]}
                  <span className="block text-xs text-muted">
                    {k === 'emotional_data'
                      ? 'Pergunta como você está em cada checklist; o diário e o coach usam a resposta. Retirar apaga o que foi registrado.'
                      : 'Com o plano Pro, os dados dos trades citados na conversa vão para a Anthropic (EUA) para gerar a resposta. Sem isso, o coach responde por regras e nada sai do servidor.'}
                    {c && ` Última mudança em ${when(c.at)}.`}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <p className="text-xs text-muted">
          Para levar os seus dados, use “Exportar backup (JSON)” acima. Dúvidas ou pedidos sobre os
          seus dados: {q.data.legal?.privacyEmail}.
        </p>
        <form
          className="space-y-2 rounded border border-down/40 p-3"
          aria-label="Excluir conta"
          onSubmit={(e) => {
            e.preventDefault();
            void remove();
          }}
        >
          <h4 className="font-semibold text-down">Excluir conta</h4>
          <p className="text-xs text-muted">
            Apaga a conta e todos os seus dados (pregões, diário, plano, treino, datasets e
            consentimentos) na hora. Não dá para desfazer: exporte antes se quiser guardar algo.
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">Digite EXCLUIR para confirmar</span>
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">Sua senha</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className={field}
            />
          </label>
          {error && (
            <p role="alert" className="text-down">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || confirmText !== 'EXCLUIR' || !password}
            className="rounded border border-down px-3 py-1.5 text-down disabled:opacity-40"
          >
            Excluir minha conta e meus dados
          </button>
        </form>
      </div>
    </section>
  );
}
