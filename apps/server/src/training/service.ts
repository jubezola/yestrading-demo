import {
  CURRICULUM,
  DRILLS,
  FOCUS,
  HELP_RESOURCES,
  LEVEL_QUIZ,
  PROP_REALITY,
  achievements,
  cardFromQuiz,
  cardsFromErrors,
  drillProgress,
  evaluatePropChallenge,
  getModule,
  gradeQuiz,
  levelFromScore,
  processScore,
  proposePlan,
  readiness,
  reviewCard,
  supportLevel,
  type DrillId,
} from '@yestrading/coach';
import {
  SCENARIOS,
  SCENARIO_LABELS,
  syncSummarySchema,
  type SyncSummary,
} from '@yestrading/shared';
import type { Store } from '../store';
import type { SessionManager } from '../sessions/manager';
import type { CoachService } from '../coach/service';

/** Código do desafio sincronizado do dia: o mesmo para todos (mesma seed, mesmo pregão). */
export function syncCodeFor(epochMs: number): string {
  return `desafio-${new Date(epochMs).toISOString().slice(0, 10)}`;
}
export const SYNC_SYMBOL = 'WINSIM';

/** Treino: onboarding, drills, desafios, conquistas, currículo, flashcards e prontidão. */
export class TrainingService {
  constructor(
    private readonly store: Store,
    private readonly coach: CoachService,
    private readonly manager: SessionManager,
    private readonly now: () => number = Date.now,
  ) {}

  async overview(userId: string) {
    const [state, all, accounts] = await Promise.all([
      this.store.getTraining(userId),
      this.coach.scope(userId, 'all'),
      this.store.listAccounts(userId),
    ]);
    const facts = this.coach.allFacts(userId, all, all.records);
    // trades contam pelo início real da sessão (o horário do trade é o do relógio simulado)
    const startedOf = (sid: string) => all.sessions.get(sid)?.startedAt ?? 0;
    const finished = new Set(
      [...all.sessions.values()].filter((s) => s.status === 'finished').map((s) => s.id),
    );

    // drills: progresso com os trades feitos desde o início de cada um
    let changed = false;
    const drills = DRILLS.map((d) => {
      const st = state.drills.find((x) => x.id === d.id);
      const progress = st
        ? drillProgress(
            d.id,
            facts.filter((f) => startedOf(f.trade.sessionId) >= st.startedAt),
            all.plan,
            finished,
          )
        : null;
      if (st && progress?.completed && st.completedAt === null) {
        st.completedAt = this.now();
        changed = true;
      }
      return {
        ...d,
        active: !!st,
        startedAt: st?.startedAt ?? null,
        completedAt: st?.completedAt ?? null,
        progress,
      };
    });
    if (changed) await this.store.saveTraining(userId, state);

    // desafio de mesa proprietária
    let challenge = null;
    if (state.challenge) {
      const c = state.challenge;
      const recs = all.records.filter(
        (r) => r.accountId === c.accountId && startedOf(r.sessionId) >= c.startedAt,
      );
      const result = evaluatePropChallenge(
        c,
        recs.map((r) => ({ ...r, day: all.sessions.get(r.sessionId)?.sessionDate ?? '' })),
      );
      const acc = accounts.find((a) => a.id === c.accountId);
      challenge = { config: c, currency: acc?.currency ?? 'BRL', result };
    }

    // score de processo: geral e do último pregão
    const lastSession = all.records.at(-1)?.sessionId;
    const lastFacts = facts.filter((f) => f.trade.sessionId === lastSession);
    const lastRow = lastSession ? all.sessions.get(lastSession) : undefined;
    return {
      onboarding: state.onboarding,
      support: supportLevel(all.records),
      drills,
      challenge,
      propReality: PROP_REALITY,
      achievements: achievements(facts, all.plan),
      process: {
        overall: processScore(facts, all.plan),
        last: lastRow
          ? {
              sessionId: lastRow.id,
              date: lastRow.sessionDate,
              symbol: lastRow.symbol,
              ...processScore(lastFacts, all.plan),
            }
          : null,
      },
      scenarios: SCENARIOS.map((id) => ({ id, label: SCENARIO_LABELS[id] })),
      levelQuiz: LEVEL_QUIZ.map(({ id, q, options }) => ({ id, q, options })),
    };
  }

  async startDrill(userId: string, id: DrillId): Promise<void> {
    const st = await this.store.getTraining(userId);
    st.drills = [
      ...st.drills.filter((d) => d.id !== id),
      { id, startedAt: this.now(), completedAt: null },
    ];
    await this.store.saveTraining(userId, st);
  }

  async stopDrill(userId: string, id: DrillId): Promise<void> {
    const st = await this.store.getTraining(userId);
    st.drills = st.drills.filter((d) => d.id !== id);
    await this.store.saveTraining(userId, st);
  }

  /** Corrige o quiz de nível e propõe o plano inicial (o usuário revisa antes de salvar). */
  async gradeOnboarding(userId: string, answers: readonly number[]) {
    const review = LEVEL_QUIZ.map((q, i) => ({
      id: q.id,
      q: q.q,
      chosen: answers[i] ?? null,
      answer: q.answer,
      options: q.options,
      explain: q.explain,
      ok: answers[i] === q.answer,
    }));
    const correct = review.filter((r) => r.ok).length;
    const level = levelFromScore(correct);
    const st = await this.store.getTraining(userId);
    st.onboarding = { ...st.onboarding, level };
    await this.store.saveTraining(userId, st);
    const current = await this.store.getPlan(userId);
    return { correct, total: LEVEL_QUIZ.length, level, plan: proposePlan(level, current), review };
  }

  async completeOnboarding(userId: string): Promise<void> {
    const st = await this.store.getTraining(userId);
    st.onboarding = { ...st.onboarding, done: true, at: this.now() };
    await this.store.saveTraining(userId, st);
  }

  async startChallenge(
    userId: string,
    cfg: { accountId: string; targetPct: number; dailyLossPct: number; maxDrawdownPct: number },
  ): Promise<boolean> {
    const acc = await this.store.getAccount(userId, cfg.accountId);
    if (!acc) return false;
    const st = await this.store.getTraining(userId);
    st.challenge = {
      ...cfg,
      startedAt: this.now(),
      startBalanceMinor: await this.store.balance(acc.id),
    };
    await this.store.saveTraining(userId, st);
    return true;
  }

  async stopChallenge(userId: string): Promise<void> {
    const st = await this.store.getTraining(userId);
    st.challenge = null;
    await this.store.saveTraining(userId, st);
  }

  async readiness(userId: string, accountId?: string) {
    const scope = await this.coach.scope(userId, accountId);
    return {
      accountId: scope.accountId,
      currency: scope.currency,
      readiness: readiness(scope.records, scope.initialMinor),
      support: supportLevel(scope.records),
      wellbeing: this.manager.wellbeingStatus(userId),
      help: HELP_RESOURCES,
    };
  }

  // ─────────────────────────────── currículo ───────────────────────────────

  async curriculum(userId: string) {
    const st = await this.store.getTraining(userId);
    return CURRICULUM.map((m) => ({
      ...m,
      quiz: m.quiz.map(({ id, q, options }) => ({ id, q, options })),
      progress: st.curriculum[m.id] ?? null,
    }));
  }

  async submitQuiz(userId: string, moduleId: string, answers: readonly number[]) {
    const mod = getModule(moduleId);
    if (!mod) return null;
    const g = gradeQuiz(mod, answers);
    const st = await this.store.getTraining(userId);
    const prev = st.curriculum[mod.id];
    st.curriculum[mod.id] = {
      best: Math.max(prev?.best ?? 0, g.correct),
      total: g.total,
      attempts: (prev?.attempts ?? 0) + 1,
      passedAt: prev?.passedAt ?? (g.passed ? this.now() : null),
    };
    await this.store.saveTraining(userId, st);
    // pergunta errada vira flashcard
    const cards = await this.store.upsertCards(userId, g.wrong.map(cardFromQuiz));
    return {
      correct: g.correct,
      total: g.total,
      passed: g.passed,
      newCards: cards,
      review: mod.quiz.map((q, i) => ({
        id: q.id,
        chosen: answers[i] ?? null,
        answer: q.answer,
        ok: answers[i] === q.answer,
        explain: q.explain,
      })),
    };
  }

  // ─────────────────────────────── flashcards ───────────────────────────────

  /** Gera (ou atualiza) os cartões a partir dos erros detectados no diário. */
  async syncCards(userId: string): Promise<number> {
    const all = await this.coach.scope(userId, 'all');
    const drafts = cardsFromErrors(this.coach.allFacts(userId, all, all.records), all.plan, FOCUS);
    return this.store.upsertCards(userId, drafts);
  }

  async cards(userId: string) {
    const now = this.now();
    const rows = await this.store.listCards(userId);
    const due = rows.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
    const next = rows.filter((c) => c.due > now).sort((a, b) => a.due - b.due)[0];
    return {
      total: rows.length,
      due: due.map(({ id, front, back, source, reps, intervalDays }) => ({
        id,
        front,
        back,
        source,
        reps,
        intervalDays,
      })),
      nextDue: next?.due ?? null,
    };
  }

  async review(userId: string, id: string, grade: number): Promise<boolean> {
    const card = (await this.store.listCards(userId)).find((c) => c.id === id);
    if (!card) return false;
    const s = reviewCard(
      { ease: card.ease, interval: card.intervalDays, reps: card.reps, due: card.due },
      grade,
      this.now(),
    );
    return this.store.saveCardReview(userId, id, s);
  }

  // ─────────────────────────── desafio sincronizado ───────────────────────────

  /** O resumo próprio (melhor pregão com o código do dia) e os importados, por score de processo. */
  async sync(userId: string) {
    const code = syncCodeFor(this.now());
    const all = await this.coach.scope(userId, 'all');
    const sessions = [...all.sessions.values()].filter(
      (s) => s.seed === code && s.status === 'finished',
    );
    let mine: SyncSummary | null = null;
    for (const s of sessions) {
      const recs = all.records.filter((r) => r.sessionId === s.id);
      const p = processScore(this.coach.allFacts(userId, all, recs), all.plan);
      if (p && (!mine || p.score > mine.score))
        mine = {
          v: 1,
          code,
          symbol: s.symbol,
          name: 'Você',
          score: p.score,
          adherence: Math.round(p.adherence * 1000) / 1000,
          risk: Math.round(p.risk * 1000) / 1000,
          discipline: Math.round(p.discipline * 1000) / 1000,
          trades: p.n,
          at: this.now(),
        };
    }
    const imported = (await this.store.listSyncResults(userId, code)).flatMap((r) => {
      const p = syncSummarySchema.safeParse(r.summary);
      return p.success ? [{ id: r.id, ...p.data }] : [];
    });
    const ranking = [...(mine ? [{ id: 'mine', ...mine }] : []), ...imported].sort(
      (a, b) => b.score - a.score,
    );
    return { code, symbol: SYNC_SYMBOL, mine, ranking };
  }

  async importSync(
    userId: string,
    summary: SyncSummary,
  ): Promise<{ ok: boolean; message?: string }> {
    const code = syncCodeFor(this.now());
    if (summary.code !== code)
      return {
        ok: false,
        message: `Esse resumo é do código ${summary.code}; o de hoje é ${code}.`,
      };
    await this.store.addSyncResult(userId, code, summary.name, summary);
    return { ok: true };
  }
}
