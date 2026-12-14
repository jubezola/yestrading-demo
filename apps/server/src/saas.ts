import type { LegalEntity } from '@yestrading/shared';

/**
 * Modo SaaS (`YES_MODE=saas`): o mesmo servidor, publicado na internet atrás de um proxy HTTPS.
 * Login obrigatório para todos, cadastro aberto com consentimentos, nada de "usuário local",
 * cookies `Secure` e limites de uso para um servidor compartilhado.
 */
export interface SaasConfig {
  /** Pausa o pregão de quem ficou este tempo sem nenhuma aba aberta. */
  idlePauseMs: number;
  /** Máximo de pregões em andamento no servidor inteiro. */
  maxLive: number;
  /** Máximo de datasets de replay por usuário. */
  maxDatasets: number;
  /** Perguntas por mês ao coach com IA externa no plano Pro. */
  llmQuota: number;
  /** URL pública do app (links dos e-mails); YES_PUBLIC_URL. */
  publicUrl: string | null;
  /** Quantos proxies há na frente do app (YES_TRUST_PROXY_HOPS). Padrão: 1. */
  proxyHops?: number;
  /** Controlador dos dados, mostrado nos Termos e na Política de privacidade. */
  legal: LegalEntity;
}

const LEGAL_ENV = {
  name: 'YES_LEGAL_NAME',
  taxId: 'YES_LEGAL_TAX_ID',
  address: 'YES_LEGAL_ADDRESS',
  privacyEmail: 'YES_PRIVACY_EMAIL',
} as const;

/**
 * Lê a configuração do SaaS. Sem a identificação do controlador (quem responde pelos dados),
 * o servidor não sobe: os textos legais não podem sair com dados inventados.
 */
export function saasFromEnv(env: NodeJS.ProcessEnv = process.env): SaasConfig | null {
  if (env.YES_MODE !== 'saas') return null;
  const missing = Object.values(LEGAL_ENV).filter((k) => !env[k]?.trim());
  if (missing.length)
    throw new Error(
      `Modo SaaS: defina ${missing.join(', ')} (controlador dos dados nos textos legais).`,
    );
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    idlePauseMs: num(env.YES_IDLE_PAUSE_SEC, 120) * 1000,
    maxLive: num(env.YES_MAX_LIVE_SESSIONS, 200),
    maxDatasets: num(env.YES_MAX_DATASETS, 20),
    llmQuota: num(env.YES_PRO_LLM_QUOTA, 200),
    publicUrl: env.YES_PUBLIC_URL?.trim().replace(/\/+$/, '') || null,
    ...(env.YES_TRUST_PROXY_HOPS
      ? { proxyHops: Math.floor(num(env.YES_TRUST_PROXY_HOPS, 1)) }
      : {}),
    legal: {
      name: env[LEGAL_ENV.name]!.trim(),
      taxId: env[LEGAL_ENV.taxId]!.trim(),
      address: env[LEGAL_ENV.address]!.trim(),
      privacyEmail: env[LEGAL_ENV.privacyEmail]!.trim(),
    },
  };
}
