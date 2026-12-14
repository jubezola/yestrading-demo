import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Modelo de dados da Fase 1. `user_id` em tudo (pronto para multiusuário/SaaS).
 * Valores monetários em unidades mínimas (inteiros); preços como número decimal.
 */
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    settingsJson: text('settings_json').notNull(),
    createdAt: integer('created_at').notNull(),
    /** Login (modo com autenticação). O usuário `local` não tem login no modo local. */
    username: text('username'),
    /** argon2id (hash-wasm), formato PHC. */
    passwordHash: text('password_hash'),
    role: text('role', { enum: ['aluno', 'mentor'] })
      .notNull()
      .default('aluno'),
    /** SaaS: e-mail (minúsculas) para confirmação e recuperação de senha. */
    email: text('email'),
    emailVerifiedAt: integer('email_verified_at'),
  },
  (t) => [
    uniqueIndex('users_username_idx').on(t.username),
    uniqueIndex('users_email_idx').on(t.email),
  ],
);

/** Sessões de login: só o hash SHA-256 do token fica no banco; o token vai num cookie httpOnly. */
export const authSessions = sqliteTable(
  'auth_sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

/** Mentor que acompanha um aluno (lê o diário e comenta). */
export const mentorships = sqliteTable(
  'mentorships',
  {
    mentorId: text('mentor_id').notNull(),
    studentId: text('student_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('mentorships_pair_idx').on(t.mentorId, t.studentId)],
);

/** Convite que o aluno gera para um mentor (código curto, uso único, expira). */
export const mentorInvites = sqliteTable('mentor_invites', {
  code: text('code').primaryKey(),
  studentId: text('student_id').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

/** Comentários no diário (do aluno ou do mentor vinculado). */
export const journalComments = sqliteTable(
  'journal_comments',
  {
    id: text('id').primaryKey(),
    journalId: text('journal_id').notNull(),
    studentId: text('student_id').notNull(),
    authorId: text('author_id').notNull(),
    text: text('text').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('journal_comments_journal_idx').on(t.journalId)],
);

/** Dados históricos importados (CSV) para o modo replay. */
export const datasets = sqliteTable(
  'datasets',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    symbol: text('symbol').notNull(),
    format: text('format').notNull(),
    timeZone: text('time_zone').notNull(),
    intervalSec: integer('interval_sec'),
    /** Dias disponíveis (JSON de ReplayDayInfo[]). */
    daysJson: text('days_json').notNull(),
    /** Barras (JSON de CsvBar[]). */
    barsJson: text('bars_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('datasets_user_idx').on(t.userId)],
);

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    currency: text('currency', { enum: ['BRL', 'EUR', 'USD'] }).notNull(),
    initialMinor: integer('initial_minor').notNull(),
    createdAt: integer('created_at').notNull(),
    /** Reset arquiva a conta (histórico preservado) e cria outra. */
    archivedAt: integer('archived_at'),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    accountId: text('account_id').notNull(),
    symbol: text('symbol').notNull(),
    seed: text('seed').notNull(),
    /** Data do pregão no fuso da bolsa (YYYY-MM-DD). */
    sessionDate: text('session_date').notNull(),
    openEpochMs: integer('open_epoch_ms').notNull(),
    configJson: text('config_json').notNull(),
    /** Log de comandos: com a seed, reconstrói a sessão inteira (determinismo). */
    commandsJson: text('commands_json').notNull(),
    /** Checklists pré-trade por id da ordem de entrada (JSON). */
    checklistsJson: text('checklists_json').notNull().default('{}'),
    step: integer('step').notNull(),
    speed: integer('speed').notNull(),
    status: text('status', { enum: ['running', 'finished'] }).notNull(),
    /** Treino (scanner ligado) ou Prova. O cenário fica no config (entra no replay). */
    mode: text('mode', { enum: ['treino', 'prova'] })
      .notNull()
      .default('treino'),
    netMinor: integer('net_minor'),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_account_idx').on(t.accountId)],
);

export const orders = sqliteTable(
  'orders',
  {
    sessionId: text('session_id').notNull(),
    userId: text('user_id').notNull(),
    ref: text('ref').notNull(),
    side: text('side').notNull(),
    type: text('type').notNull(),
    role: text('role').notNull(),
    qty: integer('qty').notNull(),
    filled: integer('filled').notNull(),
    status: text('status').notNull(),
    limitPrice: real('limit_price'),
    stopPrice: real('stop_price'),
    avgFill: real('avg_fill'),
    createdStep: integer('created_step').notNull(),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('orders_session_idx').on(t.sessionId)],
);

export const fills = sqliteTable(
  'fills',
  {
    sessionId: text('session_id').notNull(),
    userId: text('user_id').notNull(),
    ref: text('ref').notNull(),
    orderRef: text('order_ref'),
    tradeRef: text('trade_ref').notNull(),
    step: integer('step').notNull(),
    side: text('side').notNull(),
    qty: integer('qty').notNull(),
    price: real('price').notNull(),
    liquidity: text('liquidity').notNull(),
    commissionMinor: integer('commission_minor').notNull(),
    exchangeFeeMinor: integer('exchange_fee_minor').notNull(),
    source: text('source').notNull(),
  },
  (t) => [index('fills_session_idx').on(t.sessionId)],
);

export const trades = sqliteTable(
  'trades',
  {
    sessionId: text('session_id').notNull(),
    userId: text('user_id').notNull(),
    accountId: text('account_id').notNull(),
    ref: text('ref').notNull(),
    symbol: text('symbol').notNull(),
    direction: text('direction').notNull(),
    openStep: integer('open_step').notNull(),
    closeStep: integer('close_step').notNull(),
    entryQty: integer('entry_qty').notNull(),
    avgEntry: real('avg_entry').notNull(),
    avgExit: real('avg_exit').notNull(),
    initialStop: real('initial_stop'),
    initialTarget: real('initial_target'),
    stopAddedLate: integer('stop_added_late', { mode: 'boolean' }).notNull(),
    grossMinor: integer('gross_minor').notNull(),
    costsMinor: integer('costs_minor').notNull(),
    netAccountMinor: integer('net_account_minor').notNull(),
    riskMinor: integer('risk_minor'),
    r: real('r'),
    grossR: real('gross_r'),
    maePoints: real('mae_points').notNull(),
    mfePoints: real('mfe_points').notNull(),
    closeReason: text('close_reason'),
  },
  (t) => [index('trades_session_idx').on(t.sessionId), index('trades_user_idx').on(t.userId)],
);

export const ledgerEntries = sqliteTable(
  'ledger_entries',
  {
    sessionId: text('session_id').notNull(),
    userId: text('user_id').notNull(),
    accountId: text('account_id').notNull(),
    ref: integer('ref').notNull(),
    step: integer('step').notNull(),
    kind: text('kind').notNull(),
    memo: text('memo').notNull(),
    tradeRef: text('trade_ref'),
    postingsJson: text('postings_json').notNull(),
    /** Efeito no caixa da conta, para o saldo sair do ledger. */
    cashDeltaMinor: integer('cash_delta_minor').notNull(),
  },
  (t) => [index('ledger_account_idx').on(t.accountId)],
);

/** Plano de trading do usuário (JSON validado por `tradingPlanSchema`). */
export const plans = sqliteTable('plans', {
  userId: text('user_id').primaryKey(),
  planJson: text('plan_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * Diário: um registro por trade, gravado quando o trade fecha (inclusive durante a sessão).
 * `record_json` guarda o `JournalRecord` completo; a lição é editável depois.
 */
export const journalEntries = sqliteTable(
  'journal_entries',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    accountId: text('account_id').notNull(),
    sessionId: text('session_id').notNull(),
    tradeRef: text('trade_ref').notNull(),
    closeAt: integer('close_at').notNull(),
    recordJson: text('record_json').notNull(),
    lesson: text('lesson').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('journal_user_idx').on(t.userId), index('journal_account_idx').on(t.accountId)],
);

/** Estado de treino do usuário (onboarding, drills, desafio, currículo) em JSON validado. */
export const trainingState = sqliteTable('training_state', {
  userId: text('user_id').primaryKey(),
  stateJson: text('state_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Flashcards com repetição espaçada (SM-2), gerados dos erros do usuário e dos quizzes. */
export const flashcards = sqliteTable(
  'flashcards',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    key: text('key').notNull(),
    front: text('front').notNull(),
    back: text('back').notNull(),
    source: text('source', { enum: ['erro', 'quiz'] }).notNull(),
    ease: real('ease').notNull(),
    intervalDays: integer('interval_days').notNull(),
    reps: integer('reps').notNull(),
    due: integer('due').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('flashcards_user_key_idx').on(t.userId, t.key)],
);

/** Resumos do desafio sincronizado (o próprio e os importados de outras pessoas). */
export const syncResults = sqliteTable(
  'sync_results',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    summaryJson: text('summary_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('sync_user_code_idx').on(t.userId, t.code)],
);

/**
 * Consentimentos (LGPD/RGPD): histórico só de inserção. O estado atual de cada tipo é a linha
 * mais recente. Termos, privacidade e risco no cadastro; dados emocionais e IA externa opcionais.
 */
export const consents = sqliteTable(
  'consents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind', {
      enum: ['terms', 'privacy', 'risk', 'emotional_data', 'llm_external'],
    }).notNull(),
    version: text('version').notNull(),
    granted: integer('granted', { mode: 'boolean' }).notNull(),
    at: integer('at').notNull(),
  },
  (t) => [index('consents_user_idx').on(t.userId)],
);

/** Assinatura do plano Pro (espelho do processador de pagamento; a fonte é o Stripe). */
export const subscriptions = sqliteTable(
  'subscriptions',
  {
    userId: text('user_id').primaryKey(),
    provider: text('provider').notNull(),
    customerId: text('customer_id').notNull(),
    subscriptionId: text('subscription_id'),
    /** Status do processador (active, trialing, past_due, canceled, incomplete...). */
    status: text('status').notNull(),
    currentPeriodEnd: integer('current_period_end'),
    cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }).notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('subscriptions_customer_idx').on(t.customerId)],
);

/**
 * Eventos de cobrança já processados (idempotência dos webhooks) e alertas de risco
 * (disputa, reembolso, aviso de fraude) para quem opera o serviço revisar.
 */
export const billingEvents = sqliteTable(
  'billing_events',
  {
    eventId: text('event_id').primaryKey(),
    userId: text('user_id'),
    type: text('type').notNull(),
    /** Alerta de risco que precisa de revisão humana. */
    alert: integer('alert', { mode: 'boolean' }).notNull(),
    detailJson: text('detail_json').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [index('billing_events_user_idx').on(t.userId)],
);

/** Uso do coach com LLM externo por mês (cota do plano Pro). */
export const llmUsage = sqliteTable(
  'llm_usage',
  {
    /** `${userId}:${AAAA-MM}` */
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    month: text('month').notNull(),
    calls: integer('calls').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
  },
  (t) => [index('llm_usage_user_idx').on(t.userId)],
);

/** Links enviados por e-mail (confirmar endereço, redefinir senha): só o hash do token, uso único. */
export const emailTokens = sqliteTable(
  'email_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind', { enum: ['verify', 'reset'] }).notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
  },
  (t) => [index('email_tokens_user_idx').on(t.userId)],
);
