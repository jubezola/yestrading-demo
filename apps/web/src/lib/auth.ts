import { useQuery } from '@tanstack/react-query';

export interface AuthUser {
  id: string;
  name: string;
  username: string | null;
  role: 'aluno' | 'mentor';
  email: string | null;
  emailVerified: boolean;
}

export interface AuthState {
  /** local: sem login (servidor só no PC); login: modo LAN / YES_AUTH=1. */
  mode: 'local' | 'login';
  user: AuthUser | null;
  /** Primeiro acesso no modo com login: dá para assumir os dados já existentes no PC. */
  canAdoptLocal: boolean;
  /** Servidor publicado na internet (modo SaaS): cadastro com aceites e consentimentos. */
  saas: boolean;
  /** E-mail configurado no servidor: confirmação de endereço e "esqueci a senha". */
  mail: boolean;
  /** SaaS: textos legais que mudaram de versão desde o último aceite. */
  reconsent: Array<'terms' | 'privacy' | 'risk'>;
}

const HEADERS = { 'content-type': 'application/json', 'x-yes-client': '1' };

async function call<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: HEADERS,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(data.message ?? `Erro ${res.status}`);
  return data as T;
}

export const fetchMe = () => call<AuthState>('/api/auth/me');

export function useAuth() {
  return useQuery({ queryKey: ['auth'], queryFn: fetchMe, staleTime: Infinity });
}

export const login = (username: string, password: string) =>
  call<{ user: AuthUser }>('/api/auth/login', { username, password });

export const register = (b: {
  username: string;
  password: string;
  name: string;
  role: 'aluno' | 'mentor';
  adoptLocal: boolean;
  email?: string;
  consents?: { terms: true; privacy: true; risk: true; emotionalData: boolean };
}) => call<{ user: AuthUser }>('/api/auth/register', b);

export const logout = () => call<{ ok: true }>('/api/auth/logout', {});

export const forgotPassword = (email: string) => call<{ ok: true }>('/api/auth/forgot', { email });
export const resetPassword = (token: string, password: string) =>
  call<{ ok: true }>('/api/auth/reset', { token, password });
export const verifyEmail = (token: string) => call<{ ok: true }>('/api/auth/verify', { token });
export const resendVerification = () =>
  call<{ ok: true; alreadyVerified?: boolean }>('/api/auth/resend-verification', {});
