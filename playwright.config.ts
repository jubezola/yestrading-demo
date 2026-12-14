import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * E2E da Fase 5: servidor servindo o front compilado (rode `pnpm e2e`, que compila antes),
 * banco temporário novo a cada execução, Ollama falso e o Chrome já instalado (sem baixar
 * navegadores). Uma segunda instância com login cobre a tela de entrada; a terceira roda no modo
 * SaaS, no Postgres embutido (PGlite), com um Stripe falso que assina os webhooks e um SMTP falso.
 */
const PORT = 4321;
const PORT_LOGIN = 4323;
const PORT_SAAS = 4325;
const STRIPE = 4324;
const run = join(tmpdir(), `yes-e2e-${Date.now()}`);
mkdirSync(run, { recursive: true });
const url = (p: string) => `file:${join(run, p).split('\\').join('/')}`;
const server = (port: number, db: string, extra: Record<string, string> = {}) => ({
  command: 'pnpm --filter @yestrading/server start',
  url: `http://127.0.0.1:${port}/api/health`,
  reuseExistingServer: false,
  timeout: 90_000,
  env: {
    ...(process.env as Record<string, string>),
    PORT: String(port),
    YES_DB_URL: url(db),
    YES_DATA_DIR: join(run, `data-${port}`),
    LLM_PROVIDER: 'ollama',
    OLLAMA_URL: 'http://127.0.0.1:4322',
    LLM_MODEL: '',
    ...extra,
  },
});

export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'chrome',
    headless: true,
    locale: 'pt-BR',
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/fake-ollama.mjs',
      url: 'http://127.0.0.1:4322/api/tags',
      reuseExistingServer: false,
    },
    server(PORT, 'app.db'),
    server(PORT_LOGIN, 'login.db', { YES_AUTH: '1' }),
    {
      command: 'node e2e/fake-smtp.mjs',
      url: 'http://127.0.0.1:4326/health',
      reuseExistingServer: false,
    },
    {
      command: 'node e2e/fake-stripe.mjs',
      url: `http://127.0.0.1:${STRIPE}/v1/prices/price_brl`,
      reuseExistingServer: false,
    },
    server(PORT_SAAS, 'unused.db', {
      YES_MODE: 'saas',
      HOST: '127.0.0.1',
      YES_DB_URL: `pglite:${join(run, 'pg-saas')}`,
      YES_LEGAL_NAME: 'Empresa de Teste E2E Ltda.',
      YES_LEGAL_TAX_ID: '00.000.000/0001-00',
      YES_LEGAL_ADDRESS: 'Rua do Teste, 1, São Paulo',
      YES_PRIVACY_EMAIL: 'privacidade@e2e.test',
      YES_PUBLIC_URL: `http://127.0.0.1:${PORT_SAAS}`,
      STRIPE_API_KEY: 'rk_test_e2e',
      STRIPE_WEBHOOK_SECRET: 'whsec_e2e',
      STRIPE_PRICE_PRO_BRL: 'price_brl',
      STRIPE_PRICE_PRO_EUR: 'price_eur',
      STRIPE_API_BASE: `http://127.0.0.1:${STRIPE}`,
      YES_SMTP_URL: 'smtp://127.0.0.1:4327',
      YES_MAIL_FROM: 'YeStrading <nao-responda@e2e.test>',
    }),
  ],
});

export const LOGIN_URL = `http://127.0.0.1:${PORT_LOGIN}`;
export const SAAS_URL = `http://127.0.0.1:${PORT_SAAS}`;
