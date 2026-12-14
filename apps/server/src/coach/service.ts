import {
  AnthropicProvider,
  OllamaProvider,
  OpenAiCompatProvider,
  anthropicCostUsd,
  ollamaModels,
  type FetchLike,
  type LlmProvider,
  type ProviderName,
} from '@yestrading/coach/llm';
import {
  COUNTERFACTUAL_ASSUMPTIONS,
  analyzeTrade,
  buildDebrief,
  computeMetrics,
  defaultCounterfactuals,
  fmtMoney,
  fmtNum,
  fmtR,
  marketContextAt,
  runCounterfactual,
  toolArgSchemas,
  traceSession,
  type AnalysisInput,
  type CounterfactualRule,
  type CounterfactualTrade,
  type MarketContext,
  type PostTradeAnalysis,
  type SessionTrace,
  type ToolExecutor,
  type ToolName,
  type TradeFacts,
  missedInSession,
  summarizeMissed,
  type MissedSignal,
} from '@yestrading/coach';
import { generateDay, stepToVenueTime, venueTimeToStep, type MarketDay } from '@yestrading/engine';
import {
  EMOTION_LABELS,
  VENUES,
  VIOLATION_LABELS,
  getInstrument,
  getSetup,
  type Currency,
  type JournalRecord,
  type TradingPlan,
} from '@yestrading/shared';
import type { Store } from '../store';
import { replayDayFor } from '../replay';
import type { SessionManager } from '../sessions/manager';

export interface CoachEnv {
  provider: ProviderName;
  model: string | null;
  ollamaUrl: string;
  openaiUrl: string;
  openaiKey: string | null;
  anthropicKey: string | null;
}

/** Lê a configuração do coach do ambiente (.env). Padrão: Ollama local, com queda para as regras. */
export function coachEnvFromProcess(env: NodeJS.ProcessEnv = process.env): CoachEnv {
  const raw = (env.LLM_PROVIDER ?? 'ollama').trim().toLowerCase();
  const provider: ProviderName = (
    ['rules', 'ollama', 'openai_compat', 'anthropic'] as const
  ).includes(raw as ProviderName)
    ? (raw as ProviderName)
    : 'rules';
  return {
    provider,
    model: env.LLM_MODEL?.trim() || null,
    ollamaUrl: env.OLLAMA_URL?.trim() || 'http://127.0.0.1:11434',
    openaiUrl: env.OPENAI_COMPAT_URL?.trim() || 'http://127.0.0.1:1234/v1',
    openaiKey: env.OPENAI_COMPAT_API_KEY?.trim() || null,
    anthropicKey: env.ANTHROPIC_API_KEY?.trim() || null,
  };
}

export interface CoachStatus {
  provider: ProviderName;
  /** Provedor efetivo agora: "rules" quando o LLM configurado não está disponível. */
  active: ProviderName;
  model: string | null;
  remote: boolean;
  message: string;
}

/** Sessão do banco; no replay, com o dia montado do dataset (null se o dataset foi apagado). */
type SessionRow = Awaited<ReturnType<Store['listSessions']>>[number] & {
  day?: MarketDay | null;
};

export interface Scope {
  records: JournalRecord[];
  sessions: Map<string, SessionRow>;
  plan: TradingPlan;
  currency: Currency;
  initialMinor: number;
  accountId: string | null;
}

const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
const DIR = { long: 'compra', short: 'venda' } as const;

function contextText(c: MarketContext): string {
  const parts = [
    `preço ${fmtNum(c.price, 5)}`,
    `tendência de 1 min ${c.trend}${c.emaSlopeAtr !== null ? ` (EMA 21 inclinando ${fmtNum(c.emaSlopeAtr)} ATR em 5 min)` : ''}`,
    `5 min ${c.higherTfTrend}, ${c.structure}`,
    `VWAP ${fmtNum(c.vwap, 5)} (${c.aboveVwap ? 'acima' : 'abaixo'}${c.vwapDistAtr !== null ? `, ${fmtNum(Math.abs(c.vwapDistAtr))} ATR` : ''})`,
  ];
  if (c.atr !== null) parts.push(`ATR ${fmtNum(c.atr, 4)}`);
  if (c.relVolume !== null) parts.push(`volume relativo ${fmtNum(c.relVolume)}`);
  parts.push(`faixa: ${c.timeBucket}`, `${c.minutesToFlatten} min até a zeragem`);
  if (c.nextEvent)
    parts.push(
      `próximo evento "${c.nextEvent.name}" às ${c.nextEvent.time} (em ${c.nextEvent.minutes} min)`,
    );
  return `Contexto às ${c.time}: ${parts.join('; ')}.`;
}

function weekStart(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // segunda = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/**
 * Coach no servidor: monta os fatos de cada trade reconstruindo o pregão por replay
 * (contexto, stops, contrafactuais) e expõe as ferramentas que o LLM e o modo regras usam.
 */
export class CoachService {
  private readonly traces = new Map<string, SessionTrace>();
  private readonly missedCache = new Map<string, MissedSignal[]>();
  private ollamaModel: { model: string | null; at: number; error: string | null } | null = null;

  constructor(
    private readonly store: Store,
    private readonly manager: SessionManager,
    readonly env: CoachEnv,
    private readonly fetchFn: FetchLike = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  // ─────────────────────────────── provedor ───────────────────────────────

  private async detectOllamaModel(): Promise<{ model: string | null; error: string | null }> {
    if (this.env.model) return { model: this.env.model, error: null };
    if (this.ollamaModel && this.now() - this.ollamaModel.at < 30_000) return this.ollamaModel;
    try {
      const models = await ollamaModels(this.env.ollamaUrl, this.fetchFn);
      this.ollamaModel = {
        model: models[0] ?? null,
        at: this.now(),
        error: models.length ? null : 'Ollama sem modelos instalados (ex.: ollama pull <modelo>).',
      };
    } catch (e) {
      this.ollamaModel = {
        model: null,
        at: this.now(),
        error: `Ollama não encontrado em ${this.env.ollamaUrl} (${(e as Error).message}).`,
      };
    }
    return this.ollamaModel;
  }

  async provider(): Promise<LlmProvider | null> {
    const e = this.env;
    switch (e.provider) {
      case 'rules':
        return null;
      case 'ollama': {
        const { model } = await this.detectOllamaModel();
        return model ? new OllamaProvider(model, e.ollamaUrl, this.fetchFn) : null;
      }
      case 'openai_compat':
        return e.model
          ? new OpenAiCompatProvider(e.model, e.openaiUrl, e.openaiKey ?? undefined, this.fetchFn)
          : null;
      case 'anthropic':
        return e.anthropicKey
          ? new AnthropicProvider(e.model ?? DEFAULT_ANTHROPIC_MODEL, { apiKey: e.anthropicKey })
          : null;
    }
  }

  async status(): Promise<CoachStatus> {
    const e = this.env;
    const base = { provider: e.provider, model: null as string | null, remote: false };
    if (e.provider === 'rules')
      return {
        ...base,
        active: 'rules',
        message: 'Modo só regras: feedback por templates a partir dos detectores.',
      };
    if (e.provider === 'ollama') {
      const { model, error } = await this.detectOllamaModel();
      return model
        ? {
            ...base,
            active: 'ollama',
            model,
            message: `Ollama local com ${model}. Nada sai do PC.`,
          }
        : { ...base, active: 'rules', message: `${error} Usando o modo só regras.` };
    }
    if (e.provider === 'openai_compat') {
      const p = e.model ? new OpenAiCompatProvider(e.model, e.openaiUrl) : null;
      return p
        ? {
            ...base,
            active: 'openai_compat',
            model: e.model,
            remote: p.remote,
            message: p.remote
              ? `Servidor compatível com OpenAI em ${e.openaiUrl}: os dados dos trades saem do PC.`
              : `Servidor local compatível com OpenAI em ${e.openaiUrl}.`,
          }
        : {
            ...base,
            active: 'rules',
            message: 'LLM_MODEL não definido para openai_compat. Usando o modo só regras.',
          };
    }
    const model = e.model ?? DEFAULT_ANTHROPIC_MODEL;
    return e.anthropicKey
      ? {
          ...base,
          active: 'anthropic',
          model,
          remote: true,
          message: `Anthropic (${model}): os dados dos trades enviados nas perguntas saem do PC.`,
        }
      : {
          ...base,
          active: 'rules',
          model,
          message: 'ANTHROPIC_API_KEY não definida. Usando o modo só regras.',
        };
  }

  costUsd(
    model: string | null,
    usage: { inputTokens: number; outputTokens: number },
  ): number | null {
    return this.env.provider === 'anthropic' && model
      ? anthropicCostUsd(model, usage.inputTokens, usage.outputTokens)
      : null;
  }

  // ─────────────────────────────── dados ───────────────────────────────

  /** Trades, sessões e plano de uma conta (padrão: a conta do trade mais recente). */
  /** `accountId = 'all'`: todos os trades, de todas as contas (drills, conquistas, processo). */
  async scope(userId: string, accountId?: string | 'all'): Promise<Scope> {
    const [rows, sessions, plan, accounts] = await Promise.all([
      this.store.listJournal(userId),
      this.store.listSessions(userId),
      this.store.getPlan(userId),
      this.store.listAccounts(userId),
    ]);
    const all = rows.map((r) => ({
      ...r.record,
      lesson: r.lesson,
      screenshots: { entry: false, exit: false },
    }));
    const acc = accountId === 'all' ? null : (accountId ?? all.at(-1)?.accountId ?? null);
    const account = accounts.find((a) => a.id === acc);
    const records = accountId === 'all' ? all : acc ? all.filter((r) => r.accountId === acc) : [];
    return {
      records,
      sessions: new Map(
        await Promise.all(
          sessions.map(async (s) => [s.id, await this.withDay(userId, s)] as const),
        ),
      ),
      plan,
      currency: account?.currency ?? records[0]?.accountCurrency ?? 'BRL',
      initialMinor: account?.initialMinor ?? 0,
      accountId: acc,
    };
  }

  /** Para sessões de replay, anexa o dia montado das barras importadas. */
  private async withDay(userId: string, s: SessionRow): Promise<SessionRow> {
    if (!s.config.replay) return s;
    const r = await replayDayFor(this.store, userId, s.config.replay, s.config.seed).catch(
      () => null,
    );
    return { ...s, day: r?.build.day ?? null };
  }

  private trace(userId: string, row: SessionRow): SessionTrace | null {
    const live = this.manager.liveSim(userId, row.id);
    const config = live?.config ?? row.config;
    const log = live ? [...live.commandLog] : row.commands;
    const step = live?.step ?? row.step;
    const day = live?.day ?? row.day ?? undefined;
    if (config.replay && !day) return null; // dataset apagado: sem fatos de mercado
    const key = `${row.id}:${step}:${log.length}`;
    const hit = this.traces.get(key);
    if (hit) return hit;
    const t = traceSession(config, log, step, day ? { day } : {});
    this.traces.set(key, t);
    if (this.traces.size > 12) this.traces.delete(this.traces.keys().next().value!);
    return t;
  }

  /** "T3" = o T3 mais recente; "ses_x:T3" = exato. */
  resolveTrade(scope: Scope, ref: string): JournalRecord | null {
    if (ref.includes(':')) return scope.records.find((r) => r.id === ref) ?? null;
    const id = ref.toUpperCase();
    return [...scope.records].reverse().find((r) => r.tradeId === id) ?? null;
  }

  private facts(userId: string, scope: Scope, rec: JournalRecord): AnalysisInput | null {
    const row = scope.sessions.get(rec.sessionId);
    if (!row) return null;
    const tr = this.trace(userId, row);
    if (!tr) return null;
    const spec = getInstrument(rec.symbol);
    const venue = VENUES[spec.venue];
    const openStep = Math.round((rec.openAt - row.openEpochMs) / 1000);
    const closeStep = Math.round((rec.closeAt - row.openEpochMs) / 1000);
    const day = tr.sim.day;
    const cf: CounterfactualTrade = { ...rec, openStep, closeStep };
    return {
      trade: rec,
      context: marketContextAt(day, spec, openStep),
      exitContext: marketContextAt(day, spec, closeStep),
      trace: tr.trades.get(rec.tradeId) ?? null,
      counterfactuals: defaultCounterfactuals(day, spec, cf, scope.plan),
      entryTime: stepToVenueTime(venue, openStep).slice(0, 5),
      exitTime: stepToVenueTime(venue, closeStep).slice(0, 5),
    };
  }

  allFacts(userId: string, scope: Scope, recs: readonly JournalRecord[]): TradeFacts[] {
    return recs.map(
      (r) => this.facts(userId, scope, r) ?? { trade: r, context: null, trace: null },
    );
  }

  async analysis(userId: string, journalId: string): Promise<PostTradeAnalysis | null> {
    const base = await this.scope(userId);
    const owner = base.records.find((r) => r.id === journalId)
      ? base
      : await this.scope(
          userId,
          (await this.store.listJournal(userId)).find((r) => r.record.id === journalId)?.record
            .accountId,
        );
    const rec = owner.records.find((r) => r.id === journalId);
    if (!rec) return null;
    const f = this.facts(userId, owner, rec);
    if (!f) return null;
    const history = this.allFacts(
      userId,
      owner,
      owner.records.filter((r) => r.sessionId === rec.sessionId && r.id !== rec.id),
    );
    return analyzeTrade(f, owner.plan, history);
  }

  private periodRecords(scope: Scope, period: 'day' | 'week' | 'all') {
    const last = scope.records.at(-1);
    if (!last || period === 'all') return { label: 'Todos os trades', recs: scope.records };
    const dateOf = (r: JournalRecord) => scope.sessions.get(r.sessionId)?.sessionDate ?? '';
    const d = dateOf(last);
    if (period === 'day')
      return { label: `Dia ${d}`, recs: scope.records.filter((r) => dateOf(r) === d) };
    const ws = weekStart(d);
    return {
      label: `Semana de ${ws}`,
      recs: scope.records.filter((r) => dateOf(r) && weekStart(dateOf(r)) === ws),
    };
  }

  async debrief(userId: string, period: 'day' | 'week', accountId?: string) {
    const scope = await this.scope(userId, accountId);
    const { label, recs } = this.periodRecords(scope, period);
    return {
      accountId: scope.accountId,
      currency: scope.currency,
      ...buildDebrief(
        label,
        this.allFacts(userId, scope, recs),
        scope.plan,
        scope.currency,
        undefined,
        this.missed(userId, scope, period),
      ),
    };
  }

  /**
   * Setups do plano que apareceram e não foram operados nos pregões da conta no período
   * (inclusive pregões sem nenhum trade). Datas pelo pregão mais recente da conta.
   */
  private missed(userId: string, scope: Scope, period: 'day' | 'week') {
    // sem trade ainda, a conta é a do pregão mais recente (quem só observou também tem debrief)
    const sessions = [...scope.sessions.values()];
    const accountId =
      scope.accountId ??
      sessions.reduce<SessionRow | null>((a, r) => (!a || r.startedAt > a.startedAt ? r : a), null)
        ?.accountId ??
      null;
    const rows = sessions.filter((r) => r.accountId === accountId);
    const latest = rows.reduce<SessionRow | null>(
      (a, r) => (!a || r.startedAt > a.startedAt ? r : a),
      null,
    );
    if (!latest) return null;
    const inPeriod = (d: string) =>
      period === 'day' ? d === latest.sessionDate : weekStart(d) === weekStart(latest.sessionDate);
    const all: MissedSignal[] = [];
    for (const row of rows
      .filter((r) => inPeriod(r.sessionDate))
      .sort((a, b) => a.startedAt - b.startedAt)) {
      const live = this.manager.liveSim(userId, row.id);
      const upTo = live?.step ?? row.step;
      const key = `${row.id}:${upTo}:${live?.trades.length ?? -1}:${JSON.stringify(scope.plan)}`;
      let got = this.missedCache.get(key);
      if (!got) {
        const spec = getInstrument(row.symbol);
        const day =
          live?.day ??
          row.day ??
          (row.config.replay
            ? null
            : generateDay(
                row.config.seed,
                spec,
                VENUES[spec.venue],
                row.config.scenario ?? 'auto',
              ));
        if (!day) continue; // replay com dataset apagado
        const trades = live
          ? live.trades.map((t) => ({
              direction: t.direction,
              openStep: t.openStep,
              closeStep: t.closeStep ?? upTo,
            }))
          : scope.records
              .filter((rec) => rec.sessionId === row.id)
              .map((rec) => ({
                direction: rec.direction,
                openStep: Math.round((rec.openAt - row.openEpochMs) / 1000),
                closeStep: Math.round((rec.closeAt - row.openEpochMs) / 1000),
              }));
        got = missedInSession(
          { sessionId: row.id, date: row.sessionDate, day, spec, upToStep: upTo, trades },
          scope.plan,
        );
        this.missedCache.set(key, got);
        if (this.missedCache.size > 50)
          this.missedCache.delete(this.missedCache.keys().next().value!);
      }
      all.push(...got);
    }
    return summarizeMissed(all);
  }

  // ─────────────────────────────── ferramentas ───────────────────────────────

  /** Ferramentas do coach para uma conta. Toda saída é número do motor (ou texto montado com eles). */
  tools(userId: string, accountId?: string): ToolExecutor {
    let scopeP: Promise<Scope> | null = null;
    const scope = () => (scopeP ??= this.scope(userId, accountId));
    return async (name: ToolName, rawArgs: Record<string, unknown>) => {
      const parsed = toolArgSchemas[name]?.safeParse(rawArgs ?? {});
      if (!parsed) return { error: `Ferramenta desconhecida: ${name}` };
      if (!parsed.success)
        return {
          error: `Argumentos inválidos: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        };
      const s = await scope();
      const args = parsed.data as Record<string, unknown>;
      const money = (m: number) => fmtMoney(m, s.currency);
      const tradeOrError = (ref: string) => this.resolveTrade(s, ref);

      switch (name) {
        case 'get_trade': {
          const rec = tradeOrError(String(args.trade));
          if (!rec)
            return { error: `Trade ${String(args.trade)} não encontrado no diário desta conta.` };
          const f = this.facts(userId, s, rec);
          if (!f) return { error: 'Pregão do trade não encontrado.' };
          const history = this.allFacts(
            userId,
            s,
            s.records.filter((r) => r.sessionId === rec.sessionId && r.id !== rec.id),
          );
          const a = analyzeTrade(f, s.plan, history);
          return {
            journalId: rec.id,
            tradeId: rec.tradeId,
            symbol: rec.symbol,
            direction: DIR[rec.direction],
            qty: rec.entryQty,
            entryTime: f.entryTime,
            exitTime: f.exitTime,
            entry: rec.avgEntry,
            exit: rec.avgExit,
            initialStop: rec.initialStop,
            initialTarget: rec.initialTarget,
            net: money(rec.netAccountMinor),
            costs: money(rec.costsAccountMinor),
            r: rec.r,
            grossR: rec.grossR,
            maeR: rec.maeR,
            mfeR: rec.mfeR,
            exitEfficiencyPct:
              a.exitEfficiency === null ? null : Math.round(a.exitEfficiency * 100),
            closeReason: rec.closeReason,
            setup: rec.setupId ? (getSetup(rec.setupId)?.name ?? rec.setupId) : null,
            emotion: rec.emotion ? EMOTION_LABELS[rec.emotion] : null,
            confidence: rec.confidence,
            violations: rec.violations.map((v) => VIOLATION_LABELS[v]),
            context: f.context ? contextText(f.context) : null,
            findings: a.findings.map((x) => ({ label: x.label, detail: x.detail, costR: x.costR })),
            counterfactuals: a.counterfactuals
              .filter((c) => c.applicable)
              .map((c) => ({
                rule: c.label,
                exitTime: c.exitTime,
                exitPrice: c.exitPrice,
                exitReason: c.exitReason,
                r: c.r,
                net: money(c.netAccountMinor!),
                versusReal: money(c.deltaAccountMinor!),
              })),
            analysis: { text: a.text },
          };
        }
        case 'get_session_summary': {
          const sid = (args.session_id as string | undefined) ?? s.records.at(-1)?.sessionId;
          const recs = s.records.filter((r) => r.sessionId === sid);
          const row = sid ? s.sessions.get(sid) : undefined;
          if (!row || !recs.length) return { error: 'Pregão sem trades fechados nesta conta.' };
          const d = buildDebrief(
            `Pregão ${row.sessionDate} (${row.symbol})`,
            this.allFacts(userId, s, recs),
            s.plan,
            s.currency,
          );
          return {
            sessionId: row.id,
            date: row.sessionDate,
            symbol: row.symbol,
            trades: recs.map((r) => ({
              tradeId: r.tradeId,
              journalId: r.id,
              direction: DIR[r.direction],
              r: r.r,
              net: money(r.netAccountMinor),
              adherent: r.adherent,
            })),
            text: d.text,
          };
        }
        case 'get_market_context': {
          const rec = tradeOrError(String(args.trade));
          if (!rec) return { error: `Trade ${String(args.trade)} não encontrado.` };
          const row = s.sessions.get(rec.sessionId);
          if (!row) return { error: 'Pregão do trade não encontrado.' };
          const spec = getInstrument(rec.symbol);
          const tr = this.trace(userId, row);
          if (!tr) return { error: 'Dados do pregão indisponíveis (dataset do replay apagado).' };
          const step =
            typeof args.time === 'string'
              ? venueTimeToStep(VENUES[spec.venue], args.time)
              : Math.round((rec.openAt - row.openEpochMs) / 1000);
          if (step === null) return { error: `Horário ${String(args.time)} fora do pregão.` };
          if (step > tr.sim.step) return { error: 'Esse horário ainda não aconteceu no pregão.' };
          const c = marketContextAt(tr.sim.day, spec, step);
          return {
            tradeId: rec.tradeId,
            journalId: rec.id,
            symbol: rec.symbol,
            ...c,
            text: contextText(c),
          };
        }
        case 'get_user_plan': {
          const p = s.plan;
          const lim = [
            p.maxDailyLossPct !== null ? `perda diária ${fmtNum(p.maxDailyLossPct * 100)}%` : null,
            p.maxDailyLossR !== null ? `${fmtNum(p.maxDailyLossR)}R por dia` : null,
            p.maxWeeklyLossPct !== null
              ? `perda semanal ${fmtNum(p.maxWeeklyLossPct * 100)}%`
              : null,
            p.maxTradesPerDay !== null ? `${p.maxTradesPerDay} trades por dia` : null,
            p.pauseAfterConsecutiveLosses !== null
              ? `pausa de ${p.pauseMinutes} min após ${p.pauseAfterConsecutiveLosses} perdas seguidas`
              : null,
          ].filter(Boolean);
          return {
            ...p,
            riskPerTradePct: p.riskPerTradePct * 100,
            setups: p.setups.map((id) => getSetup(id)?.name ?? id),
            text:
              `Plano "${p.name}": mercados ${p.markets.join(', ')}; setups ${p.setups.map((id) => getSetup(id)?.name ?? id).join(', ')}; ` +
              `risco por trade ${fmtNum(p.riskPerTradePct * 100)}%; R:R mínimo ${fmtNum(p.minRR)}; limites: ${lim.join('; ') || 'nenhum'}; ` +
              `evitar os primeiros ${p.avoidFirstMinutes} min e os últimos ${p.avoidLastMinutes} min; modo disciplina ${p.disciplineMode ? 'ligado' : 'desligado'}.`,
          };
        }
        case 'get_stats': {
          const { label, recs: inPeriod } = this.periodRecords(
            s,
            (args.period as 'all' | 'week' | 'day') ?? 'all',
          );
          const recs = inPeriod.filter(
            (r) =>
              (!args.symbol || r.symbol === String(args.symbol).toUpperCase()) &&
              (!args.setup ||
                r.setupId === args.setup ||
                getSetup(r.setupId ?? '')?.name.toLowerCase() === String(args.setup).toLowerCase()),
          );
          if (!recs.length) return { error: 'Nenhum trade com esse filtro.' };
          const m = computeMetrics(recs, { startingEquityMinor: s.initialMinor });
          const sig =
            m.significance.label === 'insufficient'
              ? `ainda não dá para saber (amostra de ${m.n}; t = ${fmtNum(m.significance.t)})`
              : m.significance.label === 'positive'
                ? `expectativa positiva com t = ${fmtNum(m.significance.t)}`
                : `expectativa negativa com t = ${fmtNum(m.significance.t)}`;
          const out = {
            period: label,
            n: m.n,
            winRatePct: Math.round(m.winRate * 1000) / 10,
            expectancyR: Math.round(m.expectancyR * 100) / 100,
            ci95R: m.ci95?.map((x) => Math.round(x * 100) / 100) ?? null,
            profitFactor: Number.isFinite(m.profitFactor)
              ? Math.round(m.profitFactor * 100) / 100
              : null,
            net: money(m.totalNetMinor),
            costs: money(m.totalCostsMinor),
            maxDrawdownR: Math.round(m.maxDrawdownR * 100) / 100,
            longestLosingStreak: m.longestLosingStreak,
            adherentExpectancyR: Number.isFinite(m.discipline.adherent.expectancyR)
              ? Math.round(m.discipline.adherent.expectancyR * 100) / 100
              : null,
            violatingExpectancyR: Number.isFinite(m.discipline.violating.expectancyR)
              ? Math.round(m.discipline.violating.expectancyR * 100) / 100
              : null,
          };
          return {
            ...out,
            text:
              `${label}: ${out.n} trades, acerto ${fmtNum(out.winRatePct, 1)}%, expectativa ${fmtR(out.expectancyR)}` +
              (out.ci95R ? ` (IC95% ${fmtNum(out.ci95R[0]!)} a ${fmtNum(out.ci95R[1]!)}R)` : '') +
              `, profit factor ${out.profitFactor === null ? '—' : fmtNum(out.profitFactor)}, resultado ${out.net}, ` +
              `drawdown máximo ${fmtNum(out.maxDrawdownR)}R, maior sequência de perdas ${out.longestLosingStreak}. Significância: ${sig}.`,
          };
        }
        case 'get_debrief': {
          const { label, recs } = this.periodRecords(s, args.period as 'day' | 'week');
          const d = buildDebrief(
            label,
            this.allFacts(userId, s, recs),
            s.plan,
            s.currency,
            undefined,
            this.missed(userId, s, args.period as 'day' | 'week'),
          );
          return {
            ...d,
            net: money(d.netAccountMinor),
            topErrors: d.topErrors.map((e) => ({ ...e, cost: money(e.costAccountMinor) })),
          };
        }
        case 'run_counterfactual': {
          const rec = tradeOrError(String(args.trade));
          if (!rec) return { error: `Trade ${String(args.trade)} não encontrado.` };
          const row = s.sessions.get(rec.sessionId);
          if (!row) return { error: 'Pregão do trade não encontrado.' };
          const tr = this.trace(userId, row);
          if (!tr) return { error: 'Dados do pregão indisponíveis (dataset do replay apagado).' };
          const openStep = Math.round((rec.openAt - row.openEpochMs) / 1000);
          const closeStep = Math.round((rec.closeAt - row.openEpochMs) / 1000);
          const mult = typeof args.atr_mult === 'number' ? args.atr_mult : 2;
          const rule: CounterfactualRule | null =
            args.rule === 'original_bracket'
              ? { kind: 'original_bracket' }
              : args.rule === 'plan_target'
                ? { kind: 'plan_target', minRR: s.plan.minRR }
                : args.rule === 'atr_stop'
                  ? { kind: 'atr_stop', mult, minRR: s.plan.minRR }
                  : args.rule === 'atr_trail'
                    ? { kind: 'atr_trail', mult }
                    : typeof args.time === 'string'
                      ? { kind: 'exit_at', time: args.time }
                      : null;
          if (!rule) return { error: 'exit_at precisa de time (HH:MM).' };
          const c = runCounterfactual(
            tr.sim.day,
            getInstrument(rec.symbol),
            { ...rec, openStep, closeStep },
            rule,
          );
          const net = c.netAccountMinor === null ? null : money(c.netAccountMinor);
          const vs = c.deltaAccountMinor === null ? null : money(c.deltaAccountMinor);
          const text = c.applicable
            ? `${rec.tradeId} · ${c.label}: saída às ${c.exitTime} (${c.exitReason}) a ${fmtNum(c.exitPrice!, 5)} → ` +
              `${c.r !== null ? `${fmtR(c.r)} (${net})` : net}. No real: ${rec.r !== null ? `${fmtR(rec.r)} (${money(rec.netAccountMinor)})` : money(rec.netAccountMinor)}; ` +
              `diferença ${vs}. Premissas: ${COUNTERFACTUAL_ASSUMPTIONS}`
            : `${rec.tradeId} · ${c.label}: não se aplica (${c.note ?? 'sem dados'}).`;
          return {
            tradeId: rec.tradeId,
            journalId: rec.id,
            text,
            realR: rec.r,
            realNet: money(rec.netAccountMinor),
            ...c,
            net,
            versusReal: vs,
          };
        }
      }
    };
  }
}
