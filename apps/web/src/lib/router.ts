import { useEffect, useState } from 'react';

export const ROUTES = [
  { id: 'operar', label: 'Operar' },
  { id: 'diario', label: 'Diário' },
  { id: 'metricas', label: 'Métricas' },
  { id: 'plano', label: 'Plano' },
  { id: 'coach', label: 'Coach' },
  { id: 'treino', label: 'Treino' },
  { id: 'aprender', label: 'Aprender' },
  { id: 'prontidao', label: 'Prontidão' },
  { id: 'conta', label: 'Conta' },
  { id: 'impostos', label: 'Impostos' },
] as const;

/** Documentos legais: fora do menu e abertos sem login. */
export const LEGAL_ROUTES = ['termos', 'privacidade', 'risco'] as const;
/** Links que chegam por e-mail: também abrem sem login. */
export const MAIL_ROUTES = ['verificar', 'redefinir'] as const;
export type MailRouteId = (typeof MAIL_ROUTES)[number];
export type LegalRouteId = (typeof LEGAL_ROUTES)[number];

export type RouteId = (typeof ROUTES)[number]['id'] | LegalRouteId | MailRouteId;

export const isMailRoute = (r: RouteId): r is MailRouteId =>
  (MAIL_ROUTES as readonly string[]).includes(r);

export const isLegalRoute = (r: RouteId): r is LegalRouteId =>
  (LEGAL_ROUTES as readonly string[]).includes(r);

function current(): RouteId {
  const id = location.hash.replace(/^#\/?/, '').split('?')[0];
  if ((LEGAL_ROUTES as readonly string[]).includes(id ?? '')) return id as LegalRouteId;
  if ((MAIL_ROUTES as readonly string[]).includes(id ?? '')) return id as MailRouteId;
  return (ROUTES.find((r) => r.id === id)?.id ?? 'operar') as RouteId;
}

/** Roteamento por hash (#/diario): sem servidor de rotas e com voltar/avançar do navegador. */
export function useRoute(): RouteId {
  const [route, setRoute] = useState<RouteId>(current);
  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Parâmetro da hash (#/diario?t=ses_x:T3). */
export function hashParam(name: string): string | null {
  const q = location.hash.split('?')[1];
  return q ? new URLSearchParams(q).get(name) : null;
}

/** Link para abrir um trade no diário. */
export function journalLink(journalId: string): string {
  return `#/diario?t=${encodeURIComponent(journalId)}`;
}
