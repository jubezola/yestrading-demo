import { z } from 'zod';

/**
 * Documentos legais do modo SaaS (Termos de uso, Política de privacidade, Aviso de risco).
 * A versão é a data da redação: mudar o texto exige mudar a versão, e o aceite registrado
 * guarda a versão aceita.
 */
export const LEGAL_VERSIONS = {
  terms: '2026-12-05',
  privacy: '2026-12-05.2',
  risk: '2026-12-05',
} as const;

/**
 * Consentimentos registrados (LGPD art. 8º; RGPD art. 7º): cada mudança vira uma linha nova,
 * com a versão do texto e o instante. Termos, privacidade e risco são aceites do cadastro;
 * os dois últimos são opcionais e podem ser retirados a qualquer momento.
 */
export const CONSENT_KINDS = [
  'terms',
  'privacy',
  'risk',
  'emotional_data',
  'llm_external',
] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
export const OPTIONAL_CONSENTS = ['emotional_data', 'llm_external'] as const;
export type OptionalConsent = (typeof OPTIONAL_CONSENTS)[number];

/** Versão do texto que cada consentimento opcional referencia. */
export const CONSENT_VERSION: Record<ConsentKind, string> = {
  terms: LEGAL_VERSIONS.terms,
  privacy: LEGAL_VERSIONS.privacy,
  risk: LEGAL_VERSIONS.risk,
  emotional_data: LEGAL_VERSIONS.privacy,
  llm_external: LEGAL_VERSIONS.privacy,
};

/** Aceites do cadastro no SaaS: os três obrigatórios precisam ser `true`. */
export const signupConsentsSchema = z.object({
  terms: z.literal(true, { message: 'Aceite os Termos de uso (e confirme ter 18 anos ou mais).' }),
  privacy: z.literal(true, { message: 'Confirme que leu a Política de privacidade.' }),
  risk: z.literal(true, { message: 'Confirme que leu o Aviso de risco.' }),
  emotionalData: z.boolean().default(false),
});
export type SignupConsents = z.infer<typeof signupConsentsSchema>;

export const consentUpdateSchema = z.object({
  kind: z.enum(OPTIONAL_CONSENTS),
  granted: z.boolean(),
});

export interface ConsentState {
  kind: ConsentKind;
  granted: boolean;
  version: string;
  at: number;
}

/** Quem trata os dados (controlador) e o canal do titular: configurados no servidor. */
export interface LegalEntity {
  name: string;
  /** CNPJ (Brasil) ou NIF/NIPC (Portugal). */
  taxId: string;
  address: string;
  /** Contato do encarregado (LGPD) / responsável pela proteção de dados (RGPD). */
  privacyEmail: string;
}

export interface PrivacyResponse {
  saas: boolean;
  legal: LegalEntity | null;
  versions: typeof LEGAL_VERSIONS;
  consents: ConsentState[];
}
