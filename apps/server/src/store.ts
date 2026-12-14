import { randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  CONSENT_VERSION,
  DEFAULT_PLAN,
  DEFAULT_SETTINGS,
  tradingPlanSchema,
  userSettingsSchema,
  type AccountSummary,
  type ConsentKind,
  type ConsentState,
  type Currency,
  type JournalRecord,
  type TradingPlan,
  type UserSettings,
} from '@yestrading/shared';
import type { LoggedCommand, SessionConfig, SimSession } from '@yestrading/engine';
import type { Database, Db, Schema } from './db';
import { tradeToDto } from './sessions/dto';
import { trainingStateSchema, type TrainingState } from './training/state';

/** Usuário local da Fase 1 (auth multiusuário entra na Fase 5; ver ADR-0004). */
export const LOCAL_USER_ID = 'local';

const DEFAULT_ACCOUNTS: Array<{ currency: Currency; initialMinor: number }> = [
  { currency: 'BRL', initialMinor: 20_000_00 },
  { currency: 'EUR', initialMinor: 10_000_00 },
  { currency: 'USD', initialMinor: 10_000_00 },
];

/** Métodos que escrevem: executam um de cada vez, na ordem de chegada. */
let consentSeq = 0;

const WRITES = [
  'saveSettings',
  'savePlan',
  'upsertJournal',
  'setLesson',
  'insertSession',
  'saveProgress',
  'finishSession',
  'resetAccount',
  'saveTraining',
  'upsertCards',
  'saveCardReview',
  'addSyncResult',
  'createUser',
  'adoptLocalUser',
  'createAuthSession',
  'deleteAuthSession',
  'createInvite',
  'redeemInvite',
  'removeMentorship',
  'addComment',
  'addDataset',
  'deleteDataset',
  'importUser',
  'addConsents',
  'eraseEmotions',
  'deleteUser',
  'saveSubscription',
  'recordBillingEvent',
  'addLlmUsage',
  'createEmailToken',
  'consumeEmailToken',
  'markEmailVerified',
  'setPassword',
] as const;
/** Métodos que só leem: esperam a escrita em curso terminar. */
const READS = [
  'getSettings',
  'getPlan',
  'listJournal',
  'journalExists',
  'sessionOwner',
  'listAccounts',
  'getAccount',
  'balance',
  'weekToDatePnl',
  'runningSessions',
  'listSessions',
  'getTraining',
  'listCards',
  'listSyncResults',
  'getUser',
  'findUserByUsername',
  'userForToken',
  'countLoginUsers',
  'listStudents',
  'listMentors',
  'isMentorOf',
  'listComments',
  'journalOwner',
  'listDatasets',
  'consentState',
  'getSubscription',
  'userForCustomer',
  'getLlmUsage',
  'findUserByEmail',
  'hasConsent',
  'getDataset',
  'exportUser',
] as const;

/**
 * Acesso ao banco. O SQLite via libsql usa uma conexão única (sempre, no banco em memória):
 * nada pode rodar enquanto uma transação está aberta. Por isso as escritas passam por uma fila
 * e as leituras esperam a fila esvaziar.
 */
export class Store {
  private queue: Promise<unknown> = Promise.resolve();

  readonly db: Db;
  /** Tabelas do dialeto aberto (SQLite no modo local, Postgres no SaaS). */
  readonly t: Schema;

  constructor(
    readonly database: Database,
    private readonly now: () => number = Date.now,
  ) {
    this.db = database.db;
    this.t = database.schema;
    const self = this as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (const m of WRITES) {
      const orig = self[m]!.bind(this);
      self[m] = (...a) => this.exclusive(() => orig(...a));
    }
    for (const m of READS) {
      const orig = self[m]!.bind(this);
      self[m] = async (...a) => {
        await this.idle();
        return orig(...a);
      };
    }
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Espera as escritas pendentes (antes de fechar o banco). */
  async idle(): Promise<void> {
    await this.queue;
  }

  async ensureLocalUser(): Promise<void> {
    const existing = await this.db
      .select()
      .from(this.t.users)
      .where(eq(this.t.users.id, LOCAL_USER_ID));
    if (existing.length > 0) return;
    await this.db.insert(this.t.users).values({
      id: LOCAL_USER_ID,
      name: 'Local',
      settingsJson: JSON.stringify(DEFAULT_SETTINGS),
      createdAt: this.now(),
    });
    for (const a of DEFAULT_ACCOUNTS)
      await this.createAccount(LOCAL_USER_ID, a.currency, a.initialMinor);
  }

  async getSettings(userId: string): Promise<UserSettings> {
    const [u] = await this.db.select().from(this.t.users).where(eq(this.t.users.id, userId));
    if (!u) return DEFAULT_SETTINGS;
    const parsed = userSettingsSchema.safeParse(JSON.parse(u.settingsJson));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  }

  async saveSettings(userId: string, s: UserSettings): Promise<void> {
    await this.db
      .update(this.t.users)
      .set({ settingsJson: JSON.stringify(s) })
      .where(eq(this.t.users.id, userId));
  }

  async getPlan(userId: string): Promise<TradingPlan> {
    const [p] = await this.db.select().from(this.t.plans).where(eq(this.t.plans.userId, userId));
    if (!p) return DEFAULT_PLAN;
    const parsed = tradingPlanSchema.safeParse(JSON.parse(p.planJson));
    return parsed.success ? parsed.data : DEFAULT_PLAN;
  }

  async savePlan(userId: string, plan: TradingPlan): Promise<void> {
    const row = { userId, planJson: JSON.stringify(plan), updatedAt: this.now() };
    await this.db
      .insert(this.t.plans)
      .values(row)
      .onConflictDoUpdate({ target: this.t.plans.userId, set: row });
  }

  /** Grava (ou atualiza, preservando a lição) o registro do diário de um trade. */
  async upsertJournal(
    userId: string,
    rec: Omit<JournalRecord, 'lesson' | 'screenshots'>,
  ): Promise<void> {
    const now = this.now();
    await this.db
      .insert(this.t.journalEntries)
      .values({
        id: rec.id,
        userId,
        accountId: rec.accountId,
        sessionId: rec.sessionId,
        tradeRef: rec.tradeId,
        closeAt: rec.closeAt,
        recordJson: JSON.stringify(rec),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: this.t.journalEntries.id,
        set: { recordJson: JSON.stringify(rec), closeAt: rec.closeAt, updatedAt: now },
      });
  }

  async listJournal(
    userId: string,
    filter: { accountId?: string } = {},
  ): Promise<Array<{ record: Omit<JournalRecord, 'lesson' | 'screenshots'>; lesson: string }>> {
    const where = filter.accountId
      ? and(
          eq(this.t.journalEntries.userId, userId),
          eq(this.t.journalEntries.accountId, filter.accountId),
        )
      : eq(this.t.journalEntries.userId, userId);
    const rows = await this.db
      .select()
      .from(this.t.journalEntries)
      .where(where)
      .orderBy(this.t.journalEntries.closeAt);
    return rows.map((r) => ({ record: JSON.parse(r.recordJson), lesson: r.lesson }));
  }

  async setLesson(userId: string, id: string, lesson: string): Promise<boolean> {
    const res = await this.db
      .update(this.t.journalEntries)
      .set({ lesson, updatedAt: this.now() })
      .where(and(eq(this.t.journalEntries.id, id), eq(this.t.journalEntries.userId, userId)))
      .returning({ id: this.t.journalEntries.id });
    return res.length > 0;
  }

  async journalExists(userId: string, sessionId: string, tradeRef: string): Promise<boolean> {
    const [r] = await this.db
      .select({ id: this.t.journalEntries.id })
      .from(this.t.journalEntries)
      .where(
        and(
          eq(this.t.journalEntries.userId, userId),
          eq(this.t.journalEntries.sessionId, sessionId),
          eq(this.t.journalEntries.tradeRef, tradeRef),
        ),
      );
    return !!r;
  }

  async sessionOwner(sessionId: string): Promise<string | null> {
    const [s] = await this.db
      .select({ userId: this.t.sessions.userId })
      .from(this.t.sessions)
      .where(eq(this.t.sessions.id, sessionId));
    return s?.userId ?? null;
  }

  async createAccount(userId: string, currency: Currency, initialMinor: number): Promise<string> {
    const id = `acc_${randomUUID().slice(0, 8)}`;
    await this.db
      .insert(this.t.accounts)
      .values({ id, userId, currency, initialMinor, createdAt: this.now() });
    return id;
  }

  /** Contas ativas com saldo calculado a partir do ledger persistido. */
  async listAccounts(userId: string): Promise<AccountSummary[]> {
    const rows = await this.db
      .select()
      .from(this.t.accounts)
      .where(and(eq(this.t.accounts.userId, userId), isNull(this.t.accounts.archivedAt)));
    const out: AccountSummary[] = [];
    for (const a of rows)
      out.push({
        id: a.id,
        currency: a.currency,
        initialMinor: a.initialMinor,
        balanceMinor: await this.balance(a.id),
        createdAt: a.createdAt,
      });
    return out.sort((x, y) => x.currency.localeCompare(y.currency));
  }

  async getAccount(userId: string, accountId: string) {
    const [a] = await this.db
      .select()
      .from(this.t.accounts)
      .where(
        and(
          eq(this.t.accounts.id, accountId),
          eq(this.t.accounts.userId, userId),
          isNull(this.t.accounts.archivedAt),
        ),
      );
    return a ?? null;
  }

  async balance(accountId: string): Promise<number> {
    const [a] = await this.db
      .select()
      .from(this.t.accounts)
      .where(eq(this.t.accounts.id, accountId));
    if (!a) return 0;
    const [r] = await this.db
      .select({ s: sql<number>`coalesce(sum(${this.t.ledgerEntries.cashDeltaMinor}), 0)` })
      .from(this.t.ledgerEntries)
      .where(eq(this.t.ledgerEntries.accountId, accountId));
    return a.initialMinor + Number(r?.s ?? 0);
  }

  /** Reset: arquiva a conta (histórico preservado) e cria uma nova na mesma moeda. */
  async resetAccount(
    userId: string,
    accountId: string,
    initialMinor?: number,
  ): Promise<string | null> {
    // leitura interna sem passar pela fila (este método já está dentro dela)
    const a = await Store.prototype.getAccount.call(this, userId, accountId);
    if (!a) return null;
    await this.db
      .update(this.t.accounts)
      .set({ archivedAt: this.now() })
      .where(eq(this.t.accounts.id, accountId));
    return this.createAccount(userId, a.currency, initialMinor ?? a.initialMinor);
  }

  /** Resultado das sessões encerradas na semana (segunda a domingo) da data dada. */
  async weekToDatePnl(accountId: string, sessionDate: string): Promise<number> {
    const d = new Date(`${sessionDate}T00:00:00Z`);
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const from = monday.toISOString().slice(0, 10);
    const [r] = await this.db
      .select({ s: sql<number>`coalesce(sum(${this.t.sessions.netMinor}), 0)` })
      .from(this.t.sessions)
      .where(
        and(
          eq(this.t.sessions.accountId, accountId),
          eq(this.t.sessions.status, 'finished'),
          gte(this.t.sessions.sessionDate, from),
        ),
      );
    return Number(r?.s ?? 0);
  }

  /** Sessões do usuário com o necessário para reconstruir o pregão por replay (coach). */
  async listSessions(userId: string) {
    const rows = await this.db
      .select()
      .from(this.t.sessions)
      .where(eq(this.t.sessions.userId, userId))
      .orderBy(this.t.sessions.startedAt, this.t.sessions.id);
    return rows.map((r) => ({
      id: r.id,
      accountId: r.accountId,
      symbol: r.symbol,
      seed: r.seed,
      sessionDate: r.sessionDate,
      openEpochMs: r.openEpochMs,
      status: r.status,
      mode: r.mode,
      startedAt: r.startedAt,
      step: r.step,
      config: JSON.parse(r.configJson) as SessionConfig,
      commands: JSON.parse(r.commandsJson) as LoggedCommand[],
    }));
  }

  // ──────────────────────────── usuários e login ────────────────────────────

  async getUser(id: string) {
    const [u] = await this.db.select().from(this.t.users).where(eq(this.t.users.id, id));
    return u ?? null;
  }

  async findUserByUsername(username: string) {
    const [u] = await this.db
      .select()
      .from(this.t.users)
      .where(eq(this.t.users.username, username));
    return u ?? null;
  }

  /** Usuários com login (o `local` sem senha não conta). */
  async countLoginUsers(): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(this.t.users)
      .where(sql`${this.t.users.passwordHash} is not null`);
    return Number(r?.n ?? 0);
  }

  async createUser(u: {
    username: string;
    passwordHash: string;
    name: string;
    role: 'aluno' | 'mentor';
    email?: string | null;
  }): Promise<string> {
    const id = `usr_${randomUUID().slice(0, 12)}`;
    await this.db.insert(this.t.users).values({
      id,
      email: u.email ?? null,
      name: u.name,
      username: u.username,
      passwordHash: u.passwordHash,
      role: u.role,
      settingsJson: JSON.stringify(DEFAULT_SETTINGS),
      createdAt: this.now(),
    });
    for (const a of DEFAULT_ACCOUNTS) await this.createAccount(id, a.currency, a.initialMinor);
    return id;
  }

  /** Primeiro acesso no modo com login: o usuário assume os dados do modo local. */
  async adoptLocalUser(u: {
    username: string;
    passwordHash: string;
    name: string;
    role: 'aluno' | 'mentor';
  }): Promise<string> {
    await this.db
      .update(this.t.users)
      .set({ username: u.username, passwordHash: u.passwordHash, name: u.name, role: u.role })
      .where(eq(this.t.users.id, LOCAL_USER_ID));
    return LOCAL_USER_ID;
  }

  async createAuthSession(tokenHash: string, userId: string, ttlMs: number): Promise<void> {
    const now = this.now();
    await this.db
      .insert(this.t.authSessions)
      .values({ tokenHash, userId, createdAt: now, expiresAt: now + ttlMs });
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    await this.db.delete(this.t.authSessions).where(eq(this.t.authSessions.tokenHash, tokenHash));
  }

  async userForToken(tokenHash: string) {
    const [s] = await this.db
      .select()
      .from(this.t.authSessions)
      .where(eq(this.t.authSessions.tokenHash, tokenHash));
    if (!s || s.expiresAt <= this.now()) return null;
    return this.getUserRaw(s.userId);
  }

  private async getUserRaw(id: string) {
    const [u] = await this.db.select().from(this.t.users).where(eq(this.t.users.id, id));
    return u ?? null;
  }

  // ─────────────────────────────── mentoria ───────────────────────────────

  async createInvite(studentId: string, code: string, ttlMs: number): Promise<void> {
    await this.db.delete(this.t.mentorInvites).where(eq(this.t.mentorInvites.studentId, studentId));
    await this.db
      .insert(this.t.mentorInvites)
      .values({ code, studentId, expiresAt: this.now() + ttlMs });
  }

  /** Vincula o mentor ao aluno do convite. Devolve o id do aluno, ou null se inválido. */
  async redeemInvite(mentorId: string, code: string): Promise<string | null> {
    const [inv] = await this.db
      .select()
      .from(this.t.mentorInvites)
      .where(eq(this.t.mentorInvites.code, code));
    if (!inv || inv.expiresAt <= this.now() || inv.studentId === mentorId) return null;
    await this.db.delete(this.t.mentorInvites).where(eq(this.t.mentorInvites.code, code));
    await this.db
      .insert(this.t.mentorships)
      .values({ mentorId, studentId: inv.studentId, createdAt: this.now() })
      .onConflictDoNothing();
    return inv.studentId;
  }

  async removeMentorship(mentorId: string, studentId: string): Promise<void> {
    await this.db
      .delete(this.t.mentorships)
      .where(
        and(eq(this.t.mentorships.mentorId, mentorId), eq(this.t.mentorships.studentId, studentId)),
      );
  }

  async isMentorOf(mentorId: string, studentId: string): Promise<boolean> {
    const [m] = await this.db
      .select()
      .from(this.t.mentorships)
      .where(
        and(eq(this.t.mentorships.mentorId, mentorId), eq(this.t.mentorships.studentId, studentId)),
      );
    return !!m;
  }

  async listStudents(mentorId: string) {
    return this.db
      .select({ id: this.t.users.id, name: this.t.users.name, username: this.t.users.username })
      .from(this.t.mentorships)
      .innerJoin(this.t.users, eq(this.t.users.id, this.t.mentorships.studentId))
      .where(eq(this.t.mentorships.mentorId, mentorId))
      .orderBy(this.t.users.name, this.t.users.id);
  }

  async listMentors(studentId: string) {
    return this.db
      .select({ id: this.t.users.id, name: this.t.users.name, username: this.t.users.username })
      .from(this.t.mentorships)
      .innerJoin(this.t.users, eq(this.t.users.id, this.t.mentorships.mentorId))
      .where(eq(this.t.mentorships.studentId, studentId))
      .orderBy(this.t.users.name, this.t.users.id);
  }

  async journalOwner(journalId: string): Promise<string | null> {
    const [j] = await this.db
      .select({ userId: this.t.journalEntries.userId })
      .from(this.t.journalEntries)
      .where(eq(this.t.journalEntries.id, journalId));
    return j?.userId ?? null;
  }

  async addComment(c: { journalId: string; studentId: string; authorId: string; text: string }) {
    const id = `cmt_${randomUUID().slice(0, 12)}`;
    await this.db.insert(this.t.journalComments).values({ id, ...c, createdAt: this.now() });
    return id;
  }

  async listComments(journalId: string) {
    return this.db
      .select({
        id: this.t.journalComments.id,
        text: this.t.journalComments.text,
        createdAt: this.t.journalComments.createdAt,
        authorId: this.t.journalComments.authorId,
        authorName: this.t.users.name,
      })
      .from(this.t.journalComments)
      .innerJoin(this.t.users, eq(this.t.users.id, this.t.journalComments.authorId))
      .where(eq(this.t.journalComments.journalId, journalId))
      .orderBy(this.t.journalComments.createdAt);
  }

  // ─────────────────────────────── replay (CSV) ───────────────────────────────

  async addDataset(d: {
    userId: string;
    name: string;
    symbol: string;
    format: string;
    timeZone: string;
    intervalSec: number | null;
    days: unknown;
    bars: unknown;
  }): Promise<string> {
    const id = `dat_${randomUUID().slice(0, 12)}`;
    await this.db.insert(this.t.datasets).values({
      id,
      userId: d.userId,
      name: d.name,
      symbol: d.symbol,
      format: d.format,
      timeZone: d.timeZone,
      intervalSec: d.intervalSec,
      daysJson: JSON.stringify(d.days),
      barsJson: JSON.stringify(d.bars),
      createdAt: this.now(),
    });
    return id;
  }

  async listDatasets(userId: string) {
    const rows = await this.db
      .select({
        id: this.t.datasets.id,
        name: this.t.datasets.name,
        symbol: this.t.datasets.symbol,
        format: this.t.datasets.format,
        timeZone: this.t.datasets.timeZone,
        intervalSec: this.t.datasets.intervalSec,
        daysJson: this.t.datasets.daysJson,
        createdAt: this.t.datasets.createdAt,
      })
      .from(this.t.datasets)
      .where(eq(this.t.datasets.userId, userId))
      .orderBy(this.t.datasets.createdAt, this.t.datasets.id);
    return rows.map(({ daysJson, ...r }) => ({ ...r, days: JSON.parse(daysJson) as unknown }));
  }

  async getDataset(userId: string, id: string) {
    const [d] = await this.db
      .select()
      .from(this.t.datasets)
      .where(and(eq(this.t.datasets.id, id), eq(this.t.datasets.userId, userId)));
    return d ?? null;
  }

  async deleteDataset(userId: string, id: string): Promise<boolean> {
    const r = await this.db
      .delete(this.t.datasets)
      .where(and(eq(this.t.datasets.id, id), eq(this.t.datasets.userId, userId)))
      .returning({ id: this.t.datasets.id });
    return r.length > 0;
  }

  // ─────────────────────────────── backup ───────────────────────────────

  // ─────────────────────────────── e-mail ───────────────────────────────

  async findUserByEmail(email: string) {
    const [u] = await this.db.select().from(this.t.users).where(eq(this.t.users.email, email));
    return u ?? null;
  }

  /** Novo link por e-mail: invalida os anteriores do mesmo tipo ainda não usados. */
  async createEmailToken(
    userId: string,
    kind: 'verify' | 'reset',
    tokenHash: string,
    ttlMs: number,
  ): Promise<void> {
    await this.db
      .delete(this.t.emailTokens)
      .where(
        and(
          eq(this.t.emailTokens.userId, userId),
          eq(this.t.emailTokens.kind, kind),
          isNull(this.t.emailTokens.usedAt),
        ),
      );
    await this.db
      .insert(this.t.emailTokens)
      .values({ tokenHash, userId, kind, expiresAt: this.now() + ttlMs, usedAt: null });
  }

  /** Usa um link (uma vez, dentro da validade); devolve o usuário ou null. */
  async consumeEmailToken(tokenHash: string, kind: 'verify' | 'reset'): Promise<string | null> {
    const [t] = await this.db
      .select()
      .from(this.t.emailTokens)
      .where(and(eq(this.t.emailTokens.tokenHash, tokenHash), eq(this.t.emailTokens.kind, kind)));
    if (!t || t.usedAt !== null || t.expiresAt <= this.now()) return null;
    await this.db
      .update(this.t.emailTokens)
      .set({ usedAt: this.now() })
      .where(eq(this.t.emailTokens.tokenHash, tokenHash));
    return t.userId;
  }

  async markEmailVerified(userId: string): Promise<void> {
    await this.db
      .update(this.t.users)
      .set({ emailVerifiedAt: this.now() })
      .where(eq(this.t.users.id, userId));
  }

  /** Nova senha: derruba todas as sessões de login do usuário. */
  async setPassword(userId: string, passwordHash: string): Promise<void> {
    await this.db.update(this.t.users).set({ passwordHash }).where(eq(this.t.users.id, userId));
    await this.db.delete(this.t.authSessions).where(eq(this.t.authSessions.userId, userId));
  }

  // ─────────────────────────────── cobrança ───────────────────────────────

  async getSubscription(userId: string) {
    const [s] = await this.db
      .select()
      .from(this.t.subscriptions)
      .where(eq(this.t.subscriptions.userId, userId));
    return s ?? null;
  }

  async userForCustomer(customerId: string): Promise<string | null> {
    const [s] = await this.db
      .select({ userId: this.t.subscriptions.userId })
      .from(this.t.subscriptions)
      .where(eq(this.t.subscriptions.customerId, customerId));
    return s?.userId ?? null;
  }

  /** Grava o cliente do processador (antes do primeiro pagamento) ou o estado da assinatura. */
  async saveSubscription(row: {
    userId: string;
    provider: string;
    customerId: string;
    subscriptionId: string | null;
    status: string;
    currentPeriodEnd: number | null;
    cancelAtPeriodEnd: boolean;
  }): Promise<void> {
    const v = { ...row, updatedAt: this.now() };
    await this.db
      .insert(this.t.subscriptions)
      .values(v)
      .onConflictDoUpdate({ target: this.t.subscriptions.userId, set: v });
  }

  /** Registra um evento de cobrança; `false` se ele já tinha sido processado (idempotência). */
  async recordBillingEvent(e: {
    eventId: string;
    userId: string | null;
    type: string;
    alert: boolean;
    detail: unknown;
  }): Promise<boolean> {
    const r = await this.db
      .insert(this.t.billingEvents)
      .values({
        eventId: e.eventId,
        userId: e.userId,
        type: e.type,
        alert: e.alert,
        detailJson: JSON.stringify(e.detail),
        at: this.now(),
      })
      .onConflictDoNothing()
      .returning({ id: this.t.billingEvents.eventId });
    return r.length > 0;
  }

  async getLlmUsage(userId: string, month: string) {
    const [u] = await this.db
      .select()
      .from(this.t.llmUsage)
      .where(eq(this.t.llmUsage.id, `${userId}:${month}`));
    return u ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
  }

  async addLlmUsage(
    userId: string,
    month: string,
    u: { inputTokens: number; outputTokens: number },
  ): Promise<void> {
    const cur = await this.db
      .select()
      .from(this.t.llmUsage)
      .where(eq(this.t.llmUsage.id, `${userId}:${month}`));
    const prev = cur[0] ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
    const v = {
      id: `${userId}:${month}`,
      userId,
      month,
      calls: prev.calls + 1,
      inputTokens: prev.inputTokens + u.inputTokens,
      outputTokens: prev.outputTokens + u.outputTokens,
    };
    await this.db
      .insert(this.t.llmUsage)
      .values(v)
      .onConflictDoUpdate({ target: this.t.llmUsage.id, set: v });
  }

  // ─────────────────────────────── LGPD / RGPD ───────────────────────────────

  /** Registra consentimentos (linhas novas; o histórico nunca é alterado). */
  async addConsents(
    userId: string,
    list: Array<{ kind: ConsentKind; granted: boolean }>,
  ): Promise<void> {
    if (!list.length) return;
    const at = this.now();
    await this.db.insert(this.t.consents).values(
      list.map((c) => ({
        // id ordenável: instante + sequência (desempata registros do mesmo milissegundo)
        id: `cns_${String(at).padStart(14, '0')}_${String(consentSeq++).padStart(8, '0')}_${randomUUID().slice(0, 4)}`,
        userId,
        kind: c.kind,
        version: CONSENT_VERSION[c.kind],
        granted: c.granted,
        at,
      })),
    );
  }

  /** Estado atual de cada consentimento (a linha mais recente de cada tipo). */
  async consentState(userId: string): Promise<ConsentState[]> {
    const rows = await this.db
      .select()
      .from(this.t.consents)
      .where(eq(this.t.consents.userId, userId))
      .orderBy(this.t.consents.id);
    const last = new Map<ConsentKind, ConsentState>();
    for (const r of rows)
      last.set(r.kind, { kind: r.kind, granted: r.granted, version: r.version, at: r.at });
    return [...last.values()];
  }

  async hasConsent(userId: string, kind: ConsentKind): Promise<boolean> {
    return (await this.consentState(userId)).some((c) => c.kind === kind && c.granted);
  }

  /** Apaga o estado emocional registrado (retirada do consentimento): diário e checklists. */
  async eraseEmotions(userId: string): Promise<number> {
    let n = 0;
    const entries = await this.db
      .select({ id: this.t.journalEntries.id, recordJson: this.t.journalEntries.recordJson })
      .from(this.t.journalEntries)
      .where(eq(this.t.journalEntries.userId, userId));
    for (const e of entries) {
      const rec = JSON.parse(e.recordJson) as { emotion?: string | null };
      if (rec.emotion == null) continue;
      rec.emotion = null;
      n++;
      await this.db
        .update(this.t.journalEntries)
        .set({ recordJson: JSON.stringify(rec) })
        .where(eq(this.t.journalEntries.id, e.id));
    }
    const sess = await this.db
      .select({ id: this.t.sessions.id, checklistsJson: this.t.sessions.checklistsJson })
      .from(this.t.sessions)
      .where(eq(this.t.sessions.userId, userId));
    for (const s of sess) {
      const map = JSON.parse(s.checklistsJson) as Record<string, { emotion?: string | null }>;
      const touched = Object.values(map).filter((c) => c.emotion != null);
      if (!touched.length) continue;
      for (const c of touched) c.emotion = null;
      n += touched.length;
      await this.db
        .update(this.t.sessions)
        .set({ checklistsJson: JSON.stringify(map) })
        .where(eq(this.t.sessions.id, s.id));
    }
    return n;
  }

  /** Ids de todos os pregões do usuário (as imagens do diário ficam em pastas com esses nomes). */
  async sessionIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: this.t.sessions.id })
      .from(this.t.sessions)
      .where(eq(this.t.sessions.userId, userId));
    return rows.map((r) => r.id);
  }

  /**
   * Exclui a conta e todos os dados do usuário (direito de eliminação): dados de treino,
   * login, vínculos de mentoria, convites, comentários que escreveu e consentimentos.
   */
  async deleteUser(userId: string): Promise<void> {
    const t = this.t;
    await this.db.transaction(async (tx) => {
      for (const b of Object.values(backupTables(t)))
        await tx.delete(b.table).where(eq(b.col, userId));
      await tx.delete(t.journalComments).where(eq(t.journalComments.authorId, userId));
      await tx.delete(t.authSessions).where(eq(t.authSessions.userId, userId));
      await tx.delete(t.mentorInvites).where(eq(t.mentorInvites.studentId, userId));
      await tx.delete(t.mentorships).where(eq(t.mentorships.mentorId, userId));
      await tx.delete(t.mentorships).where(eq(t.mentorships.studentId, userId));
      await tx.delete(t.consents).where(eq(t.consents.userId, userId));
      await tx.delete(t.subscriptions).where(eq(t.subscriptions.userId, userId));
      await tx.delete(t.billingEvents).where(eq(t.billingEvents.userId, userId));
      await tx.delete(t.llmUsage).where(eq(t.llmUsage.userId, userId));
      await tx.delete(t.emailTokens).where(eq(t.emailTokens.userId, userId));
      await tx.delete(t.users).where(eq(t.users.id, userId));
    });
  }

  /** Exporta todos os dados do usuário (sem login, sessões de login e vínculos de mentoria). */
  async exportUser(userId: string): Promise<UserBackup> {
    const tables: Record<string, unknown[]> = {};
    for (const [name, t] of Object.entries(backupTables(this.t)))
      tables[name] = await this.db.select().from(t.table).where(eq(t.col, userId));
    const u = await this.getUserRaw(userId);
    return {
      app: 'yestrading',
      v: 1,
      exportedAt: this.now(),
      name: u?.name ?? '',
      settings: u ? (JSON.parse(u.settingsJson) as unknown) : null,
      tables,
      consents: await this.consentState(userId),
    };
  }

  /**
   * Substitui os dados do usuário pelos do backup (numa transação). Recusa se algum registro
   * do backup pertencer a outro usuário deste servidor.
   */
  async importUser(userId: string, b: UserBackup): Promise<{ ok: boolean; message?: string }> {
    for (const [name, t] of Object.entries(backupTables(this.t))) {
      if (!t.id) continue;
      const ids = (b.tables[name] ?? []).map((r) => (r as Record<string, unknown>)[t.idKey!]);
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200).filter((x): x is string => typeof x === 'string');
        if (!chunk.length) continue;
        const clash = await this.db
          .select({ id: t.id })
          .from(t.table)
          .where(and(inArray(t.id, chunk), ne(t.col, userId)))
          .limit(1);
        if (clash.length)
          return {
            ok: false,
            message: 'Esse backup já pertence a outro usuário deste servidor.',
          };
      }
    }
    await this.db.transaction(async (tx) => {
      for (const [name, t] of Object.entries(backupTables(this.t))) {
        await tx.delete(t.table).where(eq(t.col, userId));
        const rows = (b.tables[name] ?? []).map((r) => ({
          ...(r as Record<string, unknown>),
          [t.colKey]: userId,
        }));
        for (let i = 0; i < rows.length; i += 100)
          await tx.insert(t.table).values(rows.slice(i, i + 100) as never);
      }
      if (b.settings)
        await tx
          .update(this.t.users)
          .set({ settingsJson: JSON.stringify(b.settings) })
          .where(eq(this.t.users.id, userId));
    });
    return { ok: true };
  }

  // ─────────────────────────────── treino ───────────────────────────────

  async getTraining(userId: string): Promise<TrainingState> {
    const [r] = await this.db
      .select()
      .from(this.t.trainingState)
      .where(eq(this.t.trainingState.userId, userId));
    const parsed = trainingStateSchema.safeParse(r ? JSON.parse(r.stateJson) : {});
    return parsed.success ? parsed.data : trainingStateSchema.parse({});
  }

  async saveTraining(userId: string, state: TrainingState): Promise<void> {
    const json = JSON.stringify(trainingStateSchema.parse(state));
    await this.db
      .insert(this.t.trainingState)
      .values({ userId, stateJson: json, updatedAt: this.now() })
      .onConflictDoUpdate({
        target: this.t.trainingState.userId,
        set: { stateJson: json, updatedAt: this.now() },
      });
  }

  async listCards(userId: string) {
    return this.db
      .select()
      .from(this.t.flashcards)
      .where(eq(this.t.flashcards.userId, userId))
      .orderBy(this.t.flashcards.createdAt, this.t.flashcards.id);
  }

  /** Cria os cartões que faltam; nos de erro, atualiza o exemplo (frente e verso). */
  async upsertCards(
    userId: string,
    cards: ReadonlyArray<{ key: string; front: string; back: string; source: 'erro' | 'quiz' }>,
  ): Promise<number> {
    const now = this.now();
    let created = 0;
    for (const c of cards) {
      const res = await this.db
        .insert(this.t.flashcards)
        .values({
          id: `card_${randomUUID().slice(0, 12)}`,
          userId,
          key: c.key,
          front: c.front,
          back: c.back,
          source: c.source,
          ease: 2.5,
          intervalDays: 0,
          reps: 0,
          due: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [this.t.flashcards.userId, this.t.flashcards.key],
          set: { front: c.front, back: c.back, updatedAt: now },
        })
        .returning({ createdAt: this.t.flashcards.createdAt });
      if (res[0]?.createdAt === now) created++;
    }
    return created;
  }

  async saveCardReview(
    userId: string,
    id: string,
    s: { ease: number; interval: number; reps: number; due: number },
  ): Promise<boolean> {
    const res = await this.db
      .update(this.t.flashcards)
      .set({
        ease: s.ease,
        intervalDays: s.interval,
        reps: s.reps,
        due: s.due,
        updatedAt: this.now(),
      })
      .where(and(eq(this.t.flashcards.id, id), eq(this.t.flashcards.userId, userId)))
      .returning({ id: this.t.flashcards.id });
    return res.length > 0;
  }

  async addSyncResult(
    userId: string,
    code: string,
    name: string,
    summary: unknown,
  ): Promise<string> {
    const id = `sync_${randomUUID().slice(0, 12)}`;
    await this.db.insert(this.t.syncResults).values({
      id,
      userId,
      code,
      name,
      summaryJson: JSON.stringify(summary),
      createdAt: this.now(),
    });
    return id;
  }

  async listSyncResults(userId: string, code: string) {
    const rows = await this.db
      .select()
      .from(this.t.syncResults)
      .where(and(eq(this.t.syncResults.userId, userId), eq(this.t.syncResults.code, code)))
      .orderBy(this.t.syncResults.createdAt, this.t.syncResults.id);
    return rows.map((r) => ({ id: r.id, summary: JSON.parse(r.summaryJson) as unknown }));
  }

  async insertSession(row: {
    id: string;
    userId: string;
    accountId: string;
    symbol: string;
    seed: string;
    sessionDate: string;
    openEpochMs: number;
    config: SessionConfig;
    speed: number;
    mode?: 'treino' | 'prova';
  }): Promise<void> {
    await this.db.insert(this.t.sessions).values({
      id: row.id,
      userId: row.userId,
      accountId: row.accountId,
      symbol: row.symbol,
      seed: row.seed,
      sessionDate: row.sessionDate,
      openEpochMs: row.openEpochMs,
      configJson: JSON.stringify(row.config),
      commandsJson: '[]',
      step: 0,
      speed: row.speed,
      mode: row.mode ?? 'treino',
      status: 'running',
      startedAt: this.now(),
    });
  }

  async saveProgress(
    id: string,
    log: readonly LoggedCommand[],
    step: number,
    speed: number,
    checklists: Record<string, unknown> = {},
  ): Promise<void> {
    await this.db
      .update(this.t.sessions)
      .set({
        commandsJson: JSON.stringify(log),
        step,
        speed,
        checklistsJson: JSON.stringify(checklists),
      })
      .where(eq(this.t.sessions.id, id));
  }

  async runningSessions() {
    return this.db.select().from(this.t.sessions).where(eq(this.t.sessions.status, 'running'));
  }

  /** Grava o resultado final da sessão: ordens, execuções, trades e ledger (exceto a abertura). */
  async finishSession(
    id: string,
    userId: string,
    accountId: string,
    sim: SimSession,
  ): Promise<void> {
    const toPrice = (t: number) => Number((t * sim.spec.tickSize).toFixed(sim.spec.priceDecimals));
    const opening = sim.config.openingBalanceMinor;
    const net = sim.ledger.balance('cash', sim.config.accountCurrency) - opening;
    await this.db.transaction(async (tx) => {
      const os = [...sim.orders.values()];
      if (os.length)
        await tx.insert(this.t.orders).values(
          os.map((o) => ({
            sessionId: id,
            userId,
            ref: o.id,
            side: o.side,
            type: o.type,
            role: o.role,
            qty: o.qty,
            filled: o.filled,
            status: o.status,
            limitPrice: o.limit !== undefined ? toPrice(o.limit) : null,
            stopPrice: o.stop !== undefined ? toPrice(o.stop) : null,
            avgFill: o.avgFill !== null ? o.avgFill * sim.spec.tickSize : null,
            createdStep: o.createdStep,
            cancelReason: o.cancelReason ?? null,
          })),
        );
      if (sim.fills.length)
        await tx.insert(this.t.fills).values(
          sim.fills.map((f) => ({
            sessionId: id,
            userId,
            ref: f.id,
            orderRef: f.orderId,
            tradeRef: f.tradeId,
            step: f.step,
            side: f.side,
            qty: f.qty,
            price: toPrice(f.price),
            liquidity: f.liquidity,
            commissionMinor: f.commission,
            exchangeFeeMinor: f.exchangeFee,
            source: f.source,
          })),
        );
      if (sim.trades.length)
        await tx.insert(this.t.trades).values(
          sim.trades.map((t) => {
            const d = tradeToDto(t, sim.spec);
            return {
              sessionId: id,
              userId,
              accountId,
              ref: t.id,
              symbol: sim.spec.symbol,
              direction: t.direction,
              openStep: t.openStep,
              closeStep: t.closeStep ?? t.openStep,
              entryQty: t.entryQty,
              avgEntry: d.avgEntry,
              avgExit: d.avgExit ?? d.avgEntry,
              initialStop: d.initialStop,
              initialTarget: d.initialTarget,
              stopAddedLate: t.stopAddedLate,
              grossMinor: t.grossMinor,
              costsMinor: t.costsMinor,
              netAccountMinor: t.netAccountMinor,
              riskMinor: t.riskMinor,
              r: t.r,
              grossR: t.grossR,
              maePoints: d.maePoints,
              mfePoints: d.mfePoints,
              closeReason: t.closeReason,
            };
          }),
        );
      const entries = sim.ledger.entries.filter((e) => e.kind !== 'opening');
      if (entries.length)
        await tx.insert(this.t.ledgerEntries).values(
          entries.map((e) => ({
            sessionId: id,
            userId,
            accountId,
            ref: e.id,
            step: e.step,
            kind: e.kind,
            memo: e.memo,
            tradeRef: e.tradeId ?? null,
            postingsJson: JSON.stringify(e.postings),
            cashDeltaMinor: e.postings
              .filter((p) => p.account === 'cash' && p.currency === sim.config.accountCurrency)
              .reduce((a, p) => a + p.amount, 0),
          })),
        );
      await tx
        .update(this.t.sessions)
        .set({
          status: 'finished',
          netMinor: net,
          endedAt: this.now(),
          step: sim.step,
          commandsJson: JSON.stringify(sim.commandLog),
        })
        .where(eq(this.t.sessions.id, id));
    });
  }
}

export interface UserBackup {
  app: 'yestrading';
  v: 1;
  exportedAt: number;
  name: string;
  settings: unknown;
  tables: Record<string, unknown[]>;
  /** Histórico de consentimentos (só na exportação; a importação não os altera). */
  consents?: ConsentState[];
}

/** Tabelas com dados do usuário: coluna dona e chave primária (para checar conflitos). */
interface BackupTable {
  table: SQLiteTable;
  col: SQLiteColumn;
  colKey: string;
  id?: SQLiteColumn;
  idKey?: string;
}

function backupTables(s: Schema): Record<string, BackupTable> {
  return {
    accounts: {
      table: s.accounts,
      col: s.accounts.userId,
      colKey: 'userId',
      id: s.accounts.id,
      idKey: 'id',
    },
    sessions: {
      table: s.sessions,
      col: s.sessions.userId,
      colKey: 'userId',
      id: s.sessions.id,
      idKey: 'id',
    },
    orders: { table: s.orders, col: s.orders.userId, colKey: 'userId' },
    fills: { table: s.fills, col: s.fills.userId, colKey: 'userId' },
    trades: { table: s.trades, col: s.trades.userId, colKey: 'userId' },
    ledgerEntries: { table: s.ledgerEntries, col: s.ledgerEntries.userId, colKey: 'userId' },
    plans: { table: s.plans, col: s.plans.userId, colKey: 'userId' },
    journalEntries: {
      table: s.journalEntries,
      col: s.journalEntries.userId,
      colKey: 'userId',
      id: s.journalEntries.id,
      idKey: 'id',
    },
    journalComments: {
      table: s.journalComments,
      col: s.journalComments.studentId,
      colKey: 'studentId',
      id: s.journalComments.id,
      idKey: 'id',
    },
    trainingState: { table: s.trainingState, col: s.trainingState.userId, colKey: 'userId' },
    flashcards: {
      table: s.flashcards,
      col: s.flashcards.userId,
      colKey: 'userId',
      id: s.flashcards.id,
      idKey: 'id',
    },
    syncResults: {
      table: s.syncResults,
      col: s.syncResults.userId,
      colKey: 'userId',
      id: s.syncResults.id,
      idKey: 'id',
    },
    datasets: {
      table: s.datasets,
      col: s.datasets.userId,
      colKey: 'userId',
      id: s.datasets.id,
      idKey: 'id',
    },
  };
}
