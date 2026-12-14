import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { randomBytes } from 'node:crypto';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { runCoachChat } from '@yestrading/coach';
import {
  PROTOCOL_VERSION,
  INSTRUMENTS,
  VENUES,
  getInstrument,
  clientMessageSchema,
  coachChatRequestSchema,
  cardReviewSchema,
  onboardingSchema,
  propChallengeStartSchema,
  quizSubmitSchema,
  syncSummarySchema,
  DRILL_IDS,
  type CoachRef,
  type CoachStreamEvent,
  resetAccountSchema,
  journalPatchSchema,
  screenshotUploadSchema,
  tradingPlanSchema,
  userSettingsSchema,
  type JournalRecord,
  type HealthResponse,
  type ServerMessage,
  CONSENT_VERSION,
  LEGAL_VERSIONS,
  consentUpdateSchema,
  signupConsentsSchema,
  type PrivacyResponse,
} from '@yestrading/shared';
import { openDb } from './db';
import { LOCAL_USER_ID, Store } from './store';
import { SessionManager } from './sessions/manager';
import { CoachService, coachEnvFromProcess, type CoachEnv } from './coach/service';
import { TrainingService } from './training/service';
import { forgetDataset } from './replay';
import { saasFromEnv, type SaasConfig } from './saas';
import { MAIL, SmtpMailer, smtpFromEnv, type Mailer } from './mail';
import { PRO_STATUSES, type BillingEvent, type PaymentProvider } from './billing/provider';
import { StripeProvider, stripeConfigFromEnv } from './billing/stripe';
import { parseOhlcvCsv, replayDays } from '@yestrading/engine';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  authRequired,
  credentialsSchema,
  hashPassword,
  newSessionToken,
  registerSchema,
  tokenHash,
  verifyPassword,
  emailSchema,
} from './auth';

export interface AppOptions {
  /** URL do banco: `file:...` ou `:memory:`. */
  dbUrl?: string;
  /** Intervalo do heartbeat WS em ms. */
  heartbeatMs?: number;
  /** Origens aceitas no upgrade WS (proteção contra cross-site WebSocket hijacking). */
  allowedOrigins?: readonly string[];
  logger?: boolean;
  /** Relógio injetável (testes). */
  now?: () => number;
  /** Liga o relógio do mercado (desligado nos testes, que chamam `manager.tick()`). */
  startClock?: boolean;
  /** Pasta de dados (screenshots). Padrão: data/ na raiz do repositório. */
  dataDir?: string;
  /** Configuração do coach (padrão: variáveis de ambiente / .env). */
  coach?: CoachEnv;
  /** fetch usado pelos provedores de LLM (testes). */
  coachFetch?: typeof fetch;
  /** Exigir login (padrão: modo LAN ou YES_AUTH=1; ver auth.ts). */
  auth?: boolean;
  /**
   * Sem login, recusar pedidos com um nome de host alheio (DNS rebinding). Padrão: ligado.
   * Só o servidor que roda dentro do navegador desliga: lá não há rede.
   */
  checkHost?: boolean;
  /** Pasta do front compilado para servir junto (padrão: apps/web/dist com YES_SERVE_WEB=1). */
  serveWeb?: string | false;
  /** Compressão do WebSocket (permessage-deflate). Padrão: desligada (YES_WS_COMPRESSION=1 liga). */
  wsCompression?: boolean;
  /** Modo SaaS (padrão: YES_MODE=saas; ver saas.ts). Implica login obrigatório. */
  saas?: SaasConfig | null;
  /** E-mail transacional (padrão: SMTP por YES_SMTP_URL/YES_MAIL_FROM, só no SaaS). */
  mailer?: Mailer | null;
  /** Cobrança do plano Pro (padrão: Stripe pelas variáveis STRIPE_*, só no SaaS). */
  billing?: { provider: PaymentProvider; publicUrl: string } | null;
}

/** CSP do front servido pelo próprio servidor (sem scripts externos nem inline). */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Trades citados nos resultados das ferramentas (para a interface virar link). */
export function collectRefs(sources: readonly unknown[]): CoachRef[] {
  const out = new Map<string, CoachRef>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o.tradeId === 'string' && typeof o.journalId === 'string' && !out.has(o.tradeId))
      out.set(o.tradeId, { tradeId: o.tradeId, journalId: o.journalId });
    Object.values(o).forEach(walk);
  };
  sources.forEach(walk);
  return [...out.values()];
}

export const SERVER_VERSION = '0.1.0';

export const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4310',
  'http://127.0.0.1:4310',
] as const;

const SESSION_ID = /^ses_[a-z0-9-]{1,40}$/;

/**
 * Sem login, só `localhost` e endereços IP valem como host. Um site malicioso que aponte o
 * próprio domínio para 127.0.0.1 chega com o nome dele no cabeçalho e é recusado.
 */
export function localHostAllowed(host: string | undefined): boolean {
  if (!host) return true; // navegadores sempre enviam; ferramentas antigas podem não enviar
  if (host.startsWith('[')) return /^\[[0-9a-fA-F:.]+\](:\d+)?$/.test(host);
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return name === 'localhost' || /^(\d{1,3}\.){3}\d{1,3}$/.test(name);
}

const MAX_WS_MESSAGE_BYTES = 16 * 1024;
/** Mensagens WS por segundo por conexão. */
const WS_RATE = 40;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const DEFAULT_DB_URL = `file:${resolve(REPO_ROOT, 'data/yestrading.db').replace(/\\/g, '/')}`;

declare module 'fastify' {
  interface FastifyInstance {
    manager: SessionManager;
    store: Store;
  }
  interface FastifyRequest {
    /** Usuário autenticado ('' quando não há). No modo local, sempre o usuário `local`. */
    userId: string;
  }
}

export async function buildApp(opts: AppOptions = {}): Promise<FastifyInstance> {
  const heartbeatMs = opts.heartbeatMs ?? 1000;
  const allowed = new Set(opts.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS);
  const now = opts.now ?? Date.now;
  const startedAt = now();

  const dataDir = opts.dataDir ?? process.env.YES_DATA_DIR ?? resolve(REPO_ROOT, 'data');
  const saas = opts.saas !== undefined ? opts.saas : saasFromEnv();
  const stripeCfg = saas && opts.billing === undefined ? stripeConfigFromEnv() : null;
  const billingOpt =
    opts.billing !== undefined
      ? opts.billing
      : stripeCfg
        ? { provider: new StripeProvider(stripeCfg), publicUrl: stripeCfg.publicUrl }
        : null;
  const billing = saas ? (billingOpt?.provider ?? null) : null;
  const smtp = saas && opts.mailer === undefined ? smtpFromEnv() : null;
  const mailer: Mailer | null = !saas
    ? null
    : opts.mailer !== undefined
      ? opts.mailer
      : smtp
        ? new SmtpMailer(smtp)
        : null;
  // links dos e-mails apontam para a URL pública do app
  const mailBase = saas?.publicUrl ?? null;
  const billingUrl = billingOpt?.publicUrl ?? null;
  const db = await openDb(
    opts.dbUrl ?? process.env.YES_DB_URL ?? process.env.DATABASE_URL ?? DEFAULT_DB_URL,
  );
  const store = new Store(db, now);
  // no SaaS não existe o usuário "local" (dados do PC) para alguém assumir
  if (!saas) await store.ensureLocalUser();

  // SaaS: atrás do proxy HTTPS do provedor. Confia só no número de proxies que existem de
  // verdade: com `true`, o cliente escreveria o próprio IP e escaparia do limite de tentativas.
  // Tem de ser função: o Fastify ignora um número (não confia em ninguém e todos os clientes
  // passariam a dividir o IP do proxy). A porta do app não pode ficar exposta sem o proxy.
  const hops = saas?.proxyHops ?? 1;
  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: saas ? (_address: string, hop: number) => hop < hops : false,
  });
  const manager = new SessionManager(store, {
    now,
    log: (m, e) => app.log.error({ err: e }, m),
    ...(saas ? { idlePauseMs: saas.idlePauseMs, maxLive: saas.maxLive, emotionConsent: true } : {}),
  });
  await manager.restore();
  if (opts.startClock ?? true) manager.start();
  const coach = new CoachService(
    store,
    manager,
    opts.coach ?? coachEnvFromProcess(),
    opts.coachFetch,
    now,
  );
  const training = new TrainingService(store, coach, manager, now);
  app.decorate('manager', manager);
  app.decorate('store', store);
  app.addHook('onClose', async () => {
    await manager.stop();
    await store.idle();
    await db.close();
  });

  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(cookie);
  const requireAuth = !!saas || (opts.auth ?? authRequired());
  app.decorateRequest('userId', '');
  // compressão opcional (YES_WS_COMPRESSION=1): ~5x menos tráfego, mas ~2,5x a CPU e, sob carga,
  // limita a vazão de mensagens (scripts/ws-load.ts). Janela 2^12: ~24 KB por conexão (2^15: ~256 KB)
  const compress = opts.wsCompression ?? process.env.YES_WS_COMPRESSION === '1';
  await app.register(websocket, {
    options: {
      maxPayload: MAX_WS_MESSAGE_BYTES,
      perMessageDeflate: compress
        ? {
            threshold: 256,
            serverMaxWindowBits: 12,
            zlibDeflateOptions: { level: 1, memLevel: 4 },
            // o cliente só manda comandos pequenos: sem contexto do lado dele
            clientNoContextTakeover: true,
          }
        : false,
    },
  });

  if (!requireAuth && (opts.checkHost ?? true))
    app.addHook('onRequest', async (req, reply) => {
      if (!localHostAllowed(req.headers.host))
        await reply.code(403).send({
          error: 'host_not_allowed',
          message: 'Abra o YeStrading por http://127.0.0.1 ou http://localhost.',
        });
    });

  // CSRF: rotas que alteram estado exigem um cabeçalho próprio. Navegadores só enviam
  // cabeçalhos customizados de outra origem após preflight CORS, que este servidor não autoriza.
  app.addHook('onRequest', async (req, reply) => {
    // o webhook vem do processador de pagamento (protegido pela assinatura, não por cabeçalho)
    const webhook = req.url.split('?')[0] === '/api/billing/webhook';
    if (
      !webhook &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.headers['x-yes-client'] !== '1'
    ) {
      await reply.code(403).send({ error: 'missing_client_header' });
    }
  });

  // usuário da requisição: no modo local, sempre `local`; com login, o do cookie de sessão
  app.addHook('onRequest', async (req, reply) => {
    if (!requireAuth) {
      req.userId = LOCAL_USER_ID;
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    const user = token ? await store.userForToken(tokenHash(token)) : null;
    if (user) {
      req.userId = user.id;
      return;
    }
    const path = req.url.split('?')[0] ?? '';
    const isPublic =
      path === '/api/health' ||
      path === '/api/legal' ||
      path === '/api/billing/webhook' ||
      path.startsWith('/api/auth/') ||
      !(path.startsWith('/api/') || path === '/ws');
    if (!isPublic)
      await reply.code(401).send({ error: 'unauthorized', message: 'Entre com seu usuário.' });
  });

  // cabeçalhos de segurança em todas as respostas
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    if (saas) reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    return payload;
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: 'yestrading-server',
    version: SERVER_VERSION,
    protocol: PROTOCOL_VERSION,
    uptimeMs: now() - startedAt,
  }));

  app.get('/api/accounts', async (req) => store.listAccounts(req.userId));

  app.post<{ Params: { id: string } }>('/api/accounts/:id/reset', async (req, reply) => {
    const body = resetAccountSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    if (manager.hasLive(req.userId))
      return reply
        .code(409)
        .send({ error: 'session_running', message: 'Encerre o pregão antes de resetar a conta.' });
    const id = await store.resetAccount(req.userId, req.params.id, body.data.initialMinor);
    if (!id) return reply.code(404).send({ error: 'not_found' });
    return { id };
  });

  app.get('/api/settings', async (req) => store.getSettings(req.userId));

  app.put('/api/settings', async (req, reply) => {
    const parsed = userSettingsSchema.safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: 'invalid_body', issues: parsed.error.issues.map((i) => i.path.join('.')) });
    await store.saveSettings(req.userId, parsed.data);
    return parsed.data;
  });

  // ─────────────────────────── plano de trading ───────────────────────────
  app.get('/api/plan', async (req) => store.getPlan(req.userId));

  app.put('/api/plan', async (req, reply) => {
    const parsed = tradingPlanSchema.safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: 'invalid_body', issues: parsed.error.issues.map((i) => i.path.join('.')) });
    await store.savePlan(req.userId, parsed.data);
    return parsed.data;
  });

  // ───────────────────────────────── diário ─────────────────────────────────
  const shotsDir = resolve(dataDir, 'screenshots');
  const shotPath = (sessionId: string, tradeId: string, kind: 'entry' | 'exit') =>
    join(shotsDir, sessionId, `${tradeId}-${kind}.png`);
  async function journalFor(userId: string, accountId?: string): Promise<JournalRecord[]> {
    const rows = await store.listJournal(userId, accountId ? { accountId } : {});
    return rows.map(({ record, lesson }) => ({
      ...record,
      lesson,
      screenshots: {
        entry: existsSync(shotPath(record.sessionId, record.tradeId, 'entry')),
        exit: existsSync(shotPath(record.sessionId, record.tradeId, 'exit')),
      },
    }));
  }

  app.get<{ Querystring: { accountId?: string } }>('/api/journal', async (req) => {
    const accountId =
      typeof req.query.accountId === 'string' && /^acc_[a-z0-9]{1,20}$/.test(req.query.accountId)
        ? req.query.accountId
        : undefined;
    return journalFor(req.userId, accountId);
  });

  app.patch<{ Params: { id: string } }>('/api/journal/:id', async (req, reply) => {
    const body = journalPatchSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    const ok = await store.setLesson(req.userId, req.params.id, body.data.lesson);
    if (!ok) return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  /** Apaga as imagens dos pregões (o id vem do banco, mas um backup importado pode trazer qualquer texto). */
  const removeShots = async (sessionIds: readonly string[]) => {
    for (const id of sessionIds)
      if (SESSION_ID.test(id)) await rm(join(shotsDir, id), { recursive: true, force: true });
  };

  // screenshots automáticos do gráfico na entrada e na saída de cada trade
  app.post('/api/journal/screenshot', { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const body = screenshotUploadSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    const { sessionId, tradeId, kind, dataUrl } = body.data;
    if ((await store.sessionOwner(sessionId)) !== req.userId)
      return reply.code(404).send({ error: 'not_found' });
    const png = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
    if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47)
      return reply.code(400).send({ error: 'not_png' });
    const file = shotPath(sessionId, tradeId, kind);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, png);
    return { ok: true };
  });

  app.get<{ Params: { sessionId: string; file: string } }>(
    '/api/screenshots/:sessionId/:file',
    async (req, reply) => {
      const { sessionId, file } = req.params;
      const m = /^(T\d{1,6})-(entry|exit)\.png$/.exec(file);
      if (!SESSION_ID.test(sessionId) || !m) return reply.code(400).send({ error: 'invalid_path' });
      const owner = await store.sessionOwner(sessionId);
      if (!owner || !(await canSee(req.userId, owner)))
        return reply.code(404).send({ error: 'not_found' });
      const path = shotPath(sessionId, m[1]!, m[2] as 'entry' | 'exit');
      if (!existsSync(path)) return reply.code(404).send({ error: 'not_found' });
      return reply
        .type('image/png')
        .header('cache-control', 'private, max-age=3600')
        .send(await readFile(path));
    },
  );

  // ──────────────────────────────── login ────────────────────────────────
  const publicUser = (u: {
    id: string;
    name: string;
    username: string | null;
    role: string;
    email: string | null;
    emailVerifiedAt: number | null;
  }) => ({
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role as 'aluno' | 'mentor',
    email: u.email,
    emailVerified: u.emailVerifiedAt !== null,
  });
  const setSession = async (reply: FastifyReply, req: FastifyRequest, userId: string) => {
    const token = newSessionToken();
    await store.createAuthSession(tokenHash(token), userId, SESSION_TTL_MS);
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: !!saas || req.protocol === 'https',
      maxAge: SESSION_TTL_MS / 1000,
    });
  };
  // hash fixo para a verificação de usuário inexistente levar o mesmo tempo
  let dummyHash: Promise<string> | null = null;
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  const REQUIRED = ['terms', 'privacy', 'risk'] as const;
  const pendingReconsent = async (userId: string) => {
    const st = await store.consentState(userId);
    return REQUIRED.filter((k) => {
      const c = st.find((x) => x.kind === k);
      return !c?.granted || c.version !== CONSENT_VERSION[k];
    });
  };

  app.get('/api/auth/me', async (req) => {
    const u = req.userId ? await store.getUser(req.userId) : null;
    return {
      mode: requireAuth ? ('login' as const) : ('local' as const),
      user: u ? publicUser(u) : null,
      saas: !!saas,
      // e-mail configurado: confirmação de endereço e "esqueci a senha"
      mail: !!(mailer && mailBase),
      // SaaS: textos legais que mudaram de versão desde o último aceite
      reconsent: saas && u ? await pendingReconsent(u.id) : [],
      canAdoptLocal: requireAuth && !saas && (await store.countLoginUsers()) === 0,
    };
  });

  app.post('/api/auth/register', authLimit, async (req, reply) => {
    if (!requireAuth)
      return reply.code(409).send({ error: 'local_mode', message: 'Modo local: não há contas.' });
    const body = registerSchema
      .extend({
        adoptLocal: z.boolean().default(false),
        email: saas ? emailSchema : emailSchema.optional(),
      })
      .safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({
        error: 'invalid_body',
        message: body.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    const { username, password, name, role, adoptLocal } = body.data;
    const email = saas ? (body.data.email ?? null) : null;
    // SaaS: termos (18+), privacidade e risco obrigatórios; registro emocional opcional
    const consents = saas
      ? signupConsentsSchema.safeParse((req.body as { consents?: unknown }).consents ?? {})
      : null;
    if (consents && !consents.success)
      return reply.code(400).send({
        error: 'consent_required',
        message: consents.error.issues[0]?.message ?? 'Aceite os termos para criar a conta.',
      });
    if (await store.findUserByUsername(username))
      return reply.code(409).send({ error: 'taken', message: 'Esse usuário já existe.' });
    if (email && (await store.findUserByEmail(email)))
      return reply.code(409).send({
        error: 'email_taken',
        message: 'Esse e-mail já tem conta. Entre ou redefina a senha.',
      });
    const passwordHash = await hashPassword(password);
    const id =
      adoptLocal && !saas && (await store.countLoginUsers()) === 0
        ? await store.adoptLocalUser({ username, passwordHash, name, role })
        : await store.createUser({ username, passwordHash, name, role, email });
    if (consents?.success)
      await store.addConsents(id, [
        { kind: 'terms', granted: true },
        { kind: 'privacy', granted: true },
        { kind: 'risk', granted: true },
        { kind: 'emotional_data', granted: consents.data.emotionalData },
      ]);
    await setSession(reply, req, id);
    const created = (await store.getUser(id))!;
    if (email) await sendLink(created, 'verify');
    return { user: publicUser(created) };
  });

  app.post('/api/auth/login', authLimit, async (req, reply) => {
    if (!requireAuth)
      return reply.code(409).send({ error: 'local_mode', message: 'Modo local: não há login.' });
    const body = credentialsSchema.safeParse(req.body);
    const fail = () =>
      reply.code(401).send({ error: 'bad_credentials', message: 'Usuário ou senha inválidos.' });
    if (!body.success) return fail();
    const u = await store.findUserByUsername(body.data.username);
    dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    const ok = await verifyPassword(body.data.password, u?.passwordHash ?? (await dummyHash));
    if (!u || !u.passwordHash || !ok) return fail();
    await setSession(reply, req, u.id);
    return { user: publicUser(u) };
  });

  // ──────────────────── e-mail: confirmar endereço e redefinir senha ────────────────────
  const VERIFY_TTL_MS = 48 * 3600_000;
  const RESET_TTL_MS = 3600_000;
  /** Envia um link por e-mail sem travar a resposta; falhas vão para o log. */
  const sendLink = async (
    user: { id: string; name: string; email: string | null },
    kind: 'verify' | 'reset',
  ) => {
    if (!mailer || !mailBase || !user.email) return;
    const token = newSessionToken();
    await store.createEmailToken(
      user.id,
      kind,
      tokenHash(token),
      kind === 'verify' ? VERIFY_TTL_MS : RESET_TTL_MS,
    );
    const link = `${mailBase}/#/${kind === 'verify' ? 'verificar' : 'redefinir'}?token=${token}`;
    const msg = kind === 'verify' ? MAIL.verify(user.name, link) : MAIL.reset(user.name, link);
    mailer
      .send({ to: user.email, ...msg })
      .catch((err: unknown) => app.log.error({ err }, `falha ao enviar e-mail (${kind})`));
  };
  const tokenBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) });

  app.post('/api/auth/verify', authLimit, async (req, reply) => {
    const body = tokenBody.safeParse(req.body);
    const userId = body.success
      ? await store.consumeEmailToken(tokenHash(body.data.token), 'verify')
      : null;
    if (!userId)
      return reply.code(400).send({
        error: 'invalid_token',
        message: 'Link inválido ou vencido. Peça outro na página Conta.',
      });
    await store.markEmailVerified(userId);
    return { ok: true };
  });

  app.post('/api/auth/resend-verification', authLimit, async (req, reply) => {
    const u = req.userId ? await store.getUser(req.userId) : null;
    if (!u) return reply.code(401).send({ error: 'unauthorized' });
    if (!mailer || !mailBase) return reply.code(409).send({ error: 'mail_off' });
    if (u.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    await sendLink(u, 'verify');
    return { ok: true };
  });

  // sempre a mesma resposta: não revela se o e-mail tem conta
  app.post('/api/auth/forgot', authLimit, async (req, reply) => {
    if (!mailer || !mailBase) return reply.code(409).send({ error: 'mail_off' });
    const body = z.object({ email: emailSchema }).safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({ error: 'invalid_body', message: 'E-mail inválido.' });
    const u = await store.findUserByEmail(body.data.email);
    if (u) void sendLink(u, 'reset');
    return { ok: true };
  });

  app.post('/api/auth/reset', authLimit, async (req, reply) => {
    const body = tokenBody
      .extend({
        password: z.string().min(8, 'A senha precisa de pelo menos 8 caracteres.').max(200),
      })
      .safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({
        error: 'invalid_body',
        message: body.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    const userId = await store.consumeEmailToken(tokenHash(body.data.token), 'reset');
    if (!userId)
      return reply
        .code(400)
        .send({ error: 'invalid_token', message: 'Link inválido ou vencido. Peça outro.' });
    await store.setPassword(userId, await hashPassword(body.data.password));
    // quem abriu o link provou ter acesso ao e-mail
    await store.markEmailVerified(userId);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await store.deleteAuthSession(tokenHash(token));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ──────────────────────── privacidade (LGPD / RGPD) ────────────────────────
  // público: as páginas de termos, privacidade e risco abrem antes do login
  app.get('/api/legal', async () => ({
    saas: !!saas,
    legal: saas?.legal ?? null,
    versions: LEGAL_VERSIONS,
  }));

  app.get('/api/privacy', async (req): Promise<PrivacyResponse> => ({
    saas: !!saas,
    legal: saas?.legal ?? null,
    versions: LEGAL_VERSIONS,
    consents: requireAuth ? await store.consentState(req.userId) : [],
  }));

  app.put('/api/privacy/consents', async (req, reply) => {
    if (!saas)
      return reply
        .code(409)
        .send({ error: 'not_saas', message: 'Consentimentos só existem no modo SaaS.' });
    const body = consentUpdateSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    const { kind, granted } = body.data;
    await store.addConsents(req.userId, [{ kind, granted }]);
    let erased = 0;
    if (kind === 'emotional_data') {
      manager.setEmotionConsent(req.userId, granted);
      // retirada do consentimento: o que foi registrado com base nele é apagado
      if (!granted) erased = await store.eraseEmotions(req.userId);
    }
    return { consents: await store.consentState(req.userId), erased };
  });

  // novo aceite depois que um texto legal mudou de versão
  app.post('/api/privacy/accept', async (req, reply) => {
    if (!saas) return reply.code(409).send({ error: 'not_saas' });
    const pending = await pendingReconsent(req.userId);
    await store.addConsents(
      req.userId,
      pending.map((kind) => ({ kind, granted: true })),
    );
    return { accepted: pending };
  });

  app.delete('/api/account', authLimit, async (req, reply) => {
    if (!requireAuth)
      return reply.code(409).send({ error: 'local_mode', message: 'Modo local: não há conta.' });
    const body = z
      .object({ password: z.string().min(1).max(200), confirm: z.literal('EXCLUIR') })
      .safeParse(req.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ error: 'invalid_body', message: 'Digite EXCLUIR e a sua senha para confirmar.' });
    const u = await store.getUser(req.userId);
    if (!u?.passwordHash || !(await verifyPassword(body.data.password, u.passwordHash)))
      return reply.code(401).send({ error: 'bad_credentials', message: 'Senha incorreta.' });
    // assinatura ativa: cancela já no processador, para não haver nova cobrança
    const sub = await store.getSubscription(req.userId);
    if (billing && sub?.subscriptionId && sub.status !== 'canceled') {
      try {
        await billing.cancelNow(sub.subscriptionId);
      } catch (err) {
        app.log.error({ err }, 'falha ao cancelar a assinatura na exclusão da conta');
        return reply.code(502).send({
          error: 'billing_error',
          message: 'Não foi possível cancelar a assinatura agora. Tente de novo em instantes.',
        });
      }
    }
    manager.dropUser(req.userId);
    for (const d of await store.listDatasets(req.userId)) forgetDataset(d.id);
    const sessionIds = await store.sessionIds(req.userId);
    await store.deleteUser(req.userId);
    await removeShots(sessionIds);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ─────────────────────────────── mentoria ───────────────────────────────
  const me = async (req: FastifyRequest) => store.getUser(req.userId);

  app.get('/api/mentor', async (req) => ({
    mentors: await store.listMentors(req.userId),
    students: await store.listStudents(req.userId),
  }));

  // o aluno gera um código para o mentor (uso único, 24 h)
  app.post('/api/mentor/invite', async (req, reply) => {
    if (!requireAuth)
      return reply
        .code(409)
        .send({ error: 'local_mode', message: 'Mentoria só no modo com login (LAN).' });
    const code = randomBytes(5).toString('hex').toUpperCase();
    const ttl = 24 * 3600_000;
    await store.createInvite(req.userId, code, ttl);
    return { code, expiresAt: now() + ttl };
  });

  app.post('/api/mentor/redeem', async (req, reply) => {
    const body = z
      .object({
        code: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[0-9A-F]{10}$/),
      })
      .safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({ error: 'invalid_body', message: 'Código inválido.' });
    if ((await me(req))?.role !== 'mentor')
      return reply
        .code(403)
        .send({ error: 'not_mentor', message: 'Só contas de mentor usam convites.' });
    const student = await store.redeemInvite(req.userId, body.data.code);
    if (!student)
      return reply
        .code(404)
        .send({ error: 'invalid_code', message: 'Convite inválido ou expirado.' });
    return { studentId: student };
  });

  app.delete<{ Params: { id: string } }>('/api/mentor/students/:id', async (req) => {
    await store.removeMentorship(req.userId, req.params.id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/mentor/mentors/:id', async (req) => {
    await store.removeMentorship(req.params.id, req.userId);
    return { ok: true };
  });

  /** O usuário pode ver os dados do aluno? (o próprio ou o mentor vinculado) */
  const canSee = async (viewer: string, studentId: string) =>
    viewer === studentId || (await store.isMentorOf(viewer, studentId));

  app.get<{ Params: { id: string } }>('/api/mentor/students/:id/journal', async (req, reply) => {
    if (!(await store.isMentorOf(req.userId, req.params.id)))
      return reply.code(404).send({ error: 'not_found' });
    return journalFor(req.params.id);
  });

  app.get<{ Params: { id: string } }>('/api/journal/:id/comments', async (req, reply) => {
    const owner = await store.journalOwner(req.params.id);
    if (!owner || !(await canSee(req.userId, owner)))
      return reply.code(404).send({ error: 'not_found' });
    return store.listComments(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/journal/:id/comments', async (req, reply) => {
    const body = z.object({ text: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    const owner = await store.journalOwner(req.params.id);
    if (!owner || !(await canSee(req.userId, owner)))
      return reply.code(404).send({ error: 'not_found' });
    const id = await store.addComment({
      journalId: req.params.id,
      studentId: owner,
      authorId: req.userId,
      text: body.data.text,
    });
    return { id };
  });

  // ──────────────────────────── export / import ────────────────────────────
  const backupSchema = z.object({
    app: z.literal('yestrading'),
    v: z.literal(1),
    exportedAt: z.number(),
    name: z.string(),
    settings: z.unknown(),
    tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  });

  app.get('/api/export', async (req, reply) => {
    const b = await store.exportUser(req.userId);
    const date = new Date(now()).toISOString().slice(0, 10);
    reply.header('content-disposition', `attachment; filename="yestrading-backup-${date}.json"`);
    return b;
  });

  app.post('/api/import', { bodyLimit: 60 * 1024 * 1024 }, async (req, reply) => {
    const body = backupSchema.safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({
        error: 'invalid_backup',
        message: 'Arquivo não é um backup do YeStrading (versão 1).',
      });
    if (manager.hasLive(req.userId))
      return reply
        .code(409)
        .send({ error: 'session_running', message: 'Encerre o pregão antes de importar.' });
    const settings = userSettingsSchema.safeParse(body.data.settings);
    const before = saas ? await store.sessionIds(req.userId) : [];
    const r = await store.importUser(req.userId, {
      ...body.data,
      settings: settings.success ? settings.data : null,
    });
    if (!r.ok) return reply.code(409).send({ error: 'conflict', message: r.message });
    // SaaS: as imagens dos pregões substituídos ficariam órfãs e a exclusão da conta não as acharia
    if (saas) {
      const kept = new Set(await store.sessionIds(req.userId));
      await removeShots(before.filter((id) => !kept.has(id)));
    }
    const t = body.data.tables;
    return {
      ok: true,
      counts: {
        accounts: t.accounts?.length ?? 0,
        sessions: t.sessions?.length ?? 0,
        journal: t.journalEntries?.length ?? 0,
        datasets: t.datasets?.length ?? 0,
      },
    };
  });

  // ───────────────────────────── replay (CSV) ─────────────────────────────
  const validTz = (tz: string) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  };
  const datasetImportSchema = z.object({
    name: z.string().trim().min(1).max(60),
    symbol: z.enum(INSTRUMENTS.map((i) => i.symbol) as [string, ...string[]]),
    timeZone: z.string().refine(validTz, 'Fuso horário inválido.'),
    csv: z.string().min(10).max(8_000_000),
  });

  app.get('/api/datasets', async (req) => store.listDatasets(req.userId));

  app.post('/api/datasets', { bodyLimit: 10 * 1024 * 1024 }, async (req, reply) => {
    const body = datasetImportSchema.safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({
        error: 'invalid_body',
        message: body.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    const { name, symbol, timeZone, csv } = body.data;
    if (saas && (await store.listDatasets(req.userId)).length >= saas.maxDatasets)
      return reply.code(409).send({
        error: 'quota',
        message: `Limite de ${saas.maxDatasets} datasets por conta: apague um antes de importar outro.`,
      });
    const parsed = parseOhlcvCsv(csv, timeZone);
    if (!parsed.bars.length)
      return reply.code(400).send({
        error: 'no_bars',
        message: parsed.errors[0] ?? 'Nenhuma barra válida no arquivo.',
        errors: parsed.errors.slice(0, 20),
      });
    if (parsed.bars.length > 200_000)
      return reply
        .code(400)
        .send({ error: 'too_big', message: 'Arquivo grande demais (máximo de 200 mil barras).' });
    const spec = getInstrument(symbol);
    const days = replayDays(parsed.bars, VENUES[spec.venue]);
    const id = await store.addDataset({
      userId: req.userId,
      name,
      symbol,
      format: parsed.format,
      timeZone,
      intervalSec: parsed.intervalSec,
      days,
      bars: parsed.bars,
    });
    return {
      id,
      format: parsed.format,
      intervalSec: parsed.intervalSec,
      bars: parsed.bars.length,
      days,
      warnings: parsed.warnings,
      errors: parsed.errors.slice(0, 20),
    };
  });

  app.delete<{ Params: { id: string } }>('/api/datasets/:id', async (req, reply) => {
    if (manager.liveDataset(req.userId) === req.params.id)
      return reply.code(409).send({
        error: 'in_use',
        message: 'Encerre o pregão de replay antes de apagar o dataset.',
      });
    if (!(await store.deleteDataset(req.userId, req.params.id)))
      return reply.code(404).send({ error: 'not_found' });
    forgetDataset(req.params.id);
    return { ok: true };
  });

  // ─────────────────────────────── treino (Fase 4) ───────────────────────────────
  const bad = (reply: FastifyReply) => reply.code(400).send({ error: 'invalid_body' });
  const accountParam = (v: unknown) =>
    typeof v === 'string' && /^acc_[a-z0-9]{1,20}$/.test(v) ? v : undefined;

  app.get('/api/training', async (req) => training.overview(req.userId));

  app.post('/api/training/onboarding', async (req, reply) => {
    const body = onboardingSchema.safeParse(req.body);
    if (!body.success) return bad(reply);
    return training.gradeOnboarding(req.userId, body.data.answers);
  });

  app.post('/api/training/onboarding/complete', async (req) => {
    await training.completeOnboarding(req.userId);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/training/drills/:id', async (req, reply) => {
    const id = DRILL_IDS.find((d) => d === req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });
    await training.startDrill(req.userId, id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/training/drills/:id', async (req, reply) => {
    const id = DRILL_IDS.find((d) => d === req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });
    await training.stopDrill(req.userId, id);
    return { ok: true };
  });

  app.post('/api/training/challenge', async (req, reply) => {
    const body = propChallengeStartSchema.safeParse(req.body);
    if (!body.success) return bad(reply);
    if (!(await training.startChallenge(req.userId, body.data)))
      return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  app.delete('/api/training/challenge', async (req) => {
    await training.stopChallenge(req.userId);
    return { ok: true };
  });

  app.get<{ Querystring: { accountId?: string } }>('/api/readiness', async (req) =>
    training.readiness(req.userId, accountParam(req.query.accountId)),
  );

  app.get('/api/curriculum', async (req) => training.curriculum(req.userId));

  app.post<{ Params: { id: string } }>('/api/curriculum/:id/quiz', async (req, reply) => {
    const body = quizSubmitSchema.safeParse(req.body);
    if (!body.success) return bad(reply);
    const r = await training.submitQuiz(req.userId, req.params.id, body.data.answers);
    if (!r) return reply.code(404).send({ error: 'not_found' });
    return r;
  });

  app.get('/api/flashcards', async (req) => training.cards(req.userId));

  app.post('/api/flashcards/sync', async (req) => ({
    created: await training.syncCards(req.userId),
  }));

  app.post<{ Params: { id: string } }>('/api/flashcards/:id/review', async (req, reply) => {
    const body = cardReviewSchema.safeParse(req.body);
    if (!body.success) return bad(reply);
    if (!(await training.review(req.userId, req.params.id, body.data.grade)))
      return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  app.get('/api/sync', async (req) => training.sync(req.userId));

  app.post('/api/sync/import', async (req, reply) => {
    const body = syncSummarySchema.safeParse(req.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ error: 'invalid_body', message: 'Arquivo de resumo inválido.' });
    const r = await training.importSync(req.userId, body.data);
    if (!r.ok) return reply.code(409).send({ error: 'wrong_code', message: r.message });
    return r;
  });

  // ─────────────────────────────── cobrança (SaaS) ───────────────────────────────
  const month = () => new Date(now()).toISOString().slice(0, 7);
  const isPro = async (userId: string) => {
    const s = await store.getSubscription(userId);
    return (
      !!s &&
      PRO_STATUSES.has(s.status) &&
      (s.currentPeriodEnd === null || s.currentPeriodEnd > now())
    );
  };
  /** No SaaS, o LLM externo exige plano Pro, consentimento e cota do mês. */
  const coachAccess = async (userId: string): Promise<string | null> => {
    if (!saas) return null;
    if (!(await isPro(userId)))
      return 'O coach com IA externa faz parte do plano Pro. Respondendo pelas regras, com os mesmos números do motor.';
    if (!(await store.hasConsent(userId, 'llm_external')))
      return 'Para usar a IA externa, autorize o envio dos dados dos trades na página Conta (Privacidade). Respondendo pelas regras.';
    const used = await store.getLlmUsage(userId, month());
    if (used.calls >= saas.llmQuota)
      return `Cota do mês atingida (${saas.llmQuota} perguntas). Respondendo pelas regras até o próximo mês.`;
    return null;
  };

  app.get('/api/billing', async (req) => {
    const s = billing ? await store.getSubscription(req.userId) : null;
    const used = saas ? await store.getLlmUsage(req.userId, month()) : null;
    return {
      enabled: !!billing,
      prices: billing ? await billing.prices().catch(() => []) : [],
      plan: (await isPro(req.userId)) ? ('pro' as const) : ('free' as const),
      status: s?.subscriptionId ? s.status : null,
      currentPeriodEnd: s?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: s?.cancelAtPeriodEnd ?? false,
      llm: saas ? { quota: saas.llmQuota, used: used!.calls } : null,
    };
  });

  app.post('/api/billing/checkout', async (req, reply) => {
    if (!billing || !billingUrl)
      return reply.code(409).send({ error: 'billing_off', message: 'Cobrança desligada.' });
    const body = z.object({ currency: z.enum(['BRL', 'EUR']) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    if (await isPro(req.userId))
      return reply.code(409).send({ error: 'already_pro', message: 'Você já tem o plano Pro.' });
    const u = await store.getUser(req.userId);
    // com e-mail configurado, só assina quem confirmou o endereço (recibos e recuperação)
    if (mailer && mailBase && u?.email && !u.emailVerifiedAt)
      return reply.code(409).send({
        error: 'email_unverified',
        message: 'Confirme o seu e-mail antes de assinar (o link foi enviado no cadastro).',
      });
    let s = await store.getSubscription(req.userId);
    if (!s) {
      const customerId = await billing.createCustomer(
        req.userId,
        u?.name ?? req.userId,
        u?.emailVerifiedAt ? u.email : null,
      );
      await store.saveSubscription({
        userId: req.userId,
        provider: billing.name,
        customerId,
        subscriptionId: null,
        status: 'none',
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
      });
      s = await store.getSubscription(req.userId);
    }
    const url = await billing.createCheckout({
      customerId: s!.customerId,
      currency: body.data.currency,
      successUrl: `${billingUrl}/#/conta?pro=ok`,
      cancelUrl: `${billingUrl}/#/conta`,
    });
    return { url };
  });

  app.post('/api/billing/portal', async (req, reply) => {
    if (!billing || !billingUrl) return reply.code(409).send({ error: 'billing_off' });
    const s = await store.getSubscription(req.userId);
    if (!s) return reply.code(404).send({ error: 'no_customer', message: 'Sem assinatura.' });
    return {
      url: await billing.createPortal({
        customerId: s.customerId,
        returnUrl: `${billingUrl}/#/conta`,
      }),
    };
  });

  // webhook do processador: corpo bruto (para verificar a assinatura), público e sem CSRF
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body),
    );
    scope.post('/api/billing/webhook', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
      if (!billing) return reply.code(404).send({ error: 'billing_off' });
      let ev: BillingEvent;
      try {
        const sig = req.headers['stripe-signature'];
        ev = await billing.parseWebhook(
          req.body as Buffer,
          typeof sig === 'string' ? sig : undefined,
        );
      } catch (err) {
        app.log.warn({ err }, 'webhook de cobrança recusado');
        return reply.code(400).send({ error: 'invalid_signature' });
      }
      if (ev.type === 'ignored') return { received: true };
      const customerId = ev.type === 'subscription' ? ev.snapshot.customerId : ev.customerId;
      const userId = customerId ? await store.userForCustomer(customerId) : null;
      const fresh = await store.recordBillingEvent({
        eventId: ev.id,
        userId,
        type: ev.type === 'risk' ? `risk.${ev.kind}` : 'subscription',
        alert: ev.type === 'risk',
        detail: ev.type === 'subscription' ? ev.snapshot : ev,
      });
      if (!fresh) return { received: true, duplicate: true };
      if (ev.type === 'risk') {
        // disputa, reembolso ou aviso de fraude: fica registrado para revisão humana
        app.log.warn({ billing: ev, userId }, 'alerta de cobrança para revisar');
        return { received: true };
      }
      if (!userId) {
        app.log.warn({ customerId }, 'assinatura de um cliente desconhecido');
        return { received: true };
      }
      const snap = ev.snapshot;
      await store.saveSubscription({
        userId,
        provider: billing.name,
        customerId: snap.customerId,
        subscriptionId: snap.subscriptionId,
        status: snap.status,
        currentPeriodEnd: snap.currentPeriodEnd,
        cancelAtPeriodEnd: snap.cancelAtPeriodEnd,
      });
      return { received: true };
    });
  });

  // ───────────────────────────────── coach ─────────────────────────────────
  app.get('/api/coach/status', async (req) => {
    const st = await coach.status();
    const blocked = st.active === 'rules' ? null : await coachAccess(req.userId);
    return blocked
      ? { ...st, active: 'rules' as const, model: null, remote: false, message: blocked }
      : st;
  });

  app.get<{ Params: { id: string } }>('/api/coach/trade/:id', async (req, reply) => {
    if (!/^ses_[a-z0-9-]{1,40}:T\d{1,6}$/.test(req.params.id))
      return reply.code(400).send({ error: 'invalid_id' });
    const a = await coach.analysis(req.userId, req.params.id);
    if (!a) return reply.code(404).send({ error: 'not_found' });
    return a;
  });

  app.get<{ Querystring: { period?: string; accountId?: string } }>(
    '/api/coach/debrief',
    async (req, reply) => {
      const period =
        req.query.period === 'week' ? 'week' : req.query.period === 'day' ? 'day' : null;
      if (!period) return reply.code(400).send({ error: 'invalid_period' });
      const acc = req.query.accountId;
      if (acc !== undefined && !/^acc_[a-z0-9]{1,20}$/.test(acc))
        return reply.code(400).send({ error: 'invalid_account' });
      return coach.debrief(req.userId, period, acc);
    },
  );

  // resposta em streaming (NDJSON): texto conforme chega, ferramentas chamadas e o resultado final verificado
  app.post('/api/coach/chat', async (req, reply) => {
    const body = coachChatRequestSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_body' });
    const { question, history, accountId } = body.data;
    const blocked = await coachAccess(req.userId);
    const [llm, st] = await Promise.all([coach.provider(), coach.status()]);
    const provider = blocked ? null : llm;
    const status =
      blocked && st.active !== 'rules'
        ? { ...st, active: 'rules' as const, model: null, remote: false, message: blocked }
        : st;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    const send = (e: CoachStreamEvent) => {
      if (!res.writableEnded) res.write(`${JSON.stringify(e)}\n`);
    };
    send({ type: 'start', status });
    try {
      const out = await runCoachChat({
        provider,
        history,
        question,
        exec: coach.tools(req.userId, accountId),
        onText: (text) => send({ type: 'text', text }),
        onTool: (name, args) => send({ type: 'tool', name, args }),
        signal: ac.signal,
      });
      if (saas && provider) await store.addLlmUsage(req.userId, month(), out.usage);
      const { sources, ...rest } = out;
      send({
        type: 'final',
        ...rest,
        refs: collectRefs(sources),
        costUsd: coach.costUsd(provider?.model ?? null, out.usage),
      });
    } catch (err) {
      app.log.error({ err }, 'falha no chat do coach');
      send({ type: 'error', message: 'Falha ao gerar a resposta do coach.' });
    }
    res.end();
  });

  app.get(
    '/ws',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        const origin = req.headers.origin;
        // Clientes sem Origin (ferramentas locais, testes) são aceitos; navegadores sempre enviam.
        // Na LAN, o front vem do próprio servidor: aceita a mesma origem (host do pedido).
        const sameOrigin = origin === `${req.protocol}://${req.headers.host}`;
        if (origin !== undefined && !allowed.has(origin) && !sameOrigin) {
          await reply.code(403).send({ error: 'origin_not_allowed' });
          return;
        }
        if (!req.userId) await reply.code(401).send({ error: 'unauthorized' });
      },
    },
    (socket: WebSocket, req) => {
      const send = (msg: ServerMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
      };
      let seq = 0;
      let tokens = WS_RATE;
      const refill = setInterval(() => (tokens = WS_RATE), 1000);
      send({ type: 'hello', protocol: PROTOCOL_VERSION, serverTime: now() });
      const timer = setInterval(
        () => send({ type: 'heartbeat', serverTime: now(), seq: seq++ }),
        heartbeatMs,
      );
      const unsubscribe = manager.subscribe(req.userId, send);
      socket.on('close', () => {
        clearInterval(timer);
        clearInterval(refill);
        unsubscribe();
      });

      socket.on('message', (raw) => {
        if (tokens-- <= 0) {
          send({ type: 'error', code: 'rate_limited', message: 'Muitas mensagens por segundo.' });
          return;
        }
        let data: unknown;
        try {
          data = JSON.parse(raw.toString());
        } catch {
          send({ type: 'error', code: 'invalid_json', message: 'Mensagem não é JSON válido.' });
          return;
        }
        const parsed = clientMessageSchema.safeParse(data);
        if (!parsed.success) {
          send({ type: 'error', code: 'invalid_message', message: 'Mensagem fora do contrato.' });
          return;
        }
        const msg = parsed.data;
        switch (msg.type) {
          case 'ping':
            send({ type: 'pong', id: msg.id, serverTime: now() });
            break;
          case 'session.start':
            void manager.startSession(req.userId, msg).then((r) => {
              if (!r.ok)
                send({
                  type: 'error',
                  code: 'session_start_failed',
                  message: r.message ?? 'Não foi possível iniciar o pregão.',
                });
            });
            break;
          case 'session.control':
            manager.control(req.userId, msg.action, msg.speed);
            break;
          default:
            send(manager.command(req.userId, msg));
        }
      });
    },
  );

  // front compilado servido pelo próprio servidor (pnpm start / modo LAN), com CSP
  const webDir =
    opts.serveWeb ??
    (process.env.YES_SERVE_WEB === '1' ? resolve(REPO_ROOT, 'apps/web/dist') : false);
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDir,
      prefix: '/',
      setHeaders: (res, path) => {
        if (path.endsWith('.html')) {
          res.header('content-security-policy', CSP);
          res.header('cache-control', 'no-cache');
        } else res.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
  }

  return app;
}
