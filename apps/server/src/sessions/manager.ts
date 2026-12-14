import { randomUUID } from 'node:crypto';
import {
  INSTRUMENTS,
  VENUES,
  priceToTicksStrict,
  zonedDate,
  zonedTimeToEpoch,
  type ClientMessage,
  type PlaceOrderDto,
  type ServerMessage,
  type SessionMetaDto,
  DEFAULT_PLAN,
  type Checklist,
  type SingleOrderDto,
  type Speed,
  type TradingPlan,
  DEFAULT_LOCAL_TIME_ZONE,
  zonedParts,
  type SessionEventDto,
  type SessionMode,
  type SetupSignalDto,
} from '@yestrading/shared';
import {
  evaluateWellbeing,
  DayScanner,
  signalText,
  supportLevel,
  type SupportLevel,
} from '@yestrading/coach';
import {
  SimSession,
  barAt,
  buildBars,
  replayHistory,
  syntheticHistory,
  type Command,
  type MarketHistory,
  type EngineEvent,
  type SessionConfig,
  type SingleOrderInput,
} from '@yestrading/engine';
import type { Store } from '../store';
import { buildJournalRecord } from './journal';
import { replayDayFor, type ReplayInfo } from '../replay';

function replayMeta(r: ReplayInfo, date: string): NonNullable<SessionMetaDto['replay']> {
  return { name: r.name, date, intervalSec: r.intervalSec, dataEndStep: r.build.dataEndStep };
}

/**
 * Pregões anteriores para o stack de tempos gráficos: no replay, os dias reais do dataset antes do
 * dia escolhido; no sintético, derivados da seed e colados no fechamento/máxima/mínima anteriores.
 */
function historyFor(
  sim: SimSession,
  openEpochMs: number,
  replay: { info: ReplayInfo; date: string } | null,
): MarketHistory {
  const venue = VENUES[sim.spec.venue];
  const sessionDate = zonedDate(openEpochMs, venue.timeZone);
  return replay
    ? replayHistory(
        replay.info.bars,
        replay.date,
        sim.spec,
        venue,
        sessionDate,
        replay.info.intervalSec,
      )
    : syntheticHistory(sim.day, sim.spec, venue, sessionDate);
}
import {
  barToDto,
  historyToDto,
  eventsToDto,
  fillToDto,
  marketToDto,
  orderToDto,
  positionToDto,
  tradeToDto,
} from './dto';

export type Subscriber = (msg: ServerMessage) => void;

interface LiveSession {
  id: string;
  userId: string;
  accountId: string;
  sim: SimSession;
  meta: SessionMetaDto;
  speed: Speed;
  paused: boolean;
  carry: number;
  lastMinuteSent: number;
  sentTrades: number;
  sentFills: number;
  pending: EngineEvent[];
  dirty: boolean;
  lastPersist: number;
  persisting: boolean;
  finished: boolean;
  /** Plano vigente quando a sessão começou (regras de aderência do diário). */
  plan: TradingPlan;
  /** Pregões anteriores por tempo gráfico (stack 1D/4H/15m/5m). */
  history: MarketHistory;
  /** Checklist pré-trade por id da ordem de entrada. */
  checklists: Map<string, Checklist>;
  /** O aluno consentiu registrar o estado emocional? (sempre sim fora do SaaS) */
  emotionOk: boolean;
  /** Quantos trades fechados já foram gravados no diário. */
  journaled: number;
  mode: SessionMode;
  /** Nível de apoio do coach (explicações do scanner mais curtas com bom processo). */
  support: SupportLevel;
  /** Sinais do scanner já emitidos (modo Treino). */
  signals: SetupSignalDto[];
  /** Minutos fechados já varridos pelo scanner. */
  lastScanMinute: number;
  /** Scanner incremental do pregão (criado no primeiro uso, no modo Treino). */
  scanner: DayScanner | null;
  /** Eventos gerados fora do motor (scanner, bem-estar), enviados na próxima atualização. */
  extraEvents: SessionEventDto[];
  lateNightWarned: boolean;
}

/** Tempo de tela e pausa obrigatória por usuário (relógio real). */
interface ScreenTime {
  activeMs: number;
  pausedSince: number | null;
  pauseUntil: number;
  pauseMessage: string | null;
}

/** Pausa contínua (pregão pausado ou sem pregão) que zera o tempo de tela. */
const BREAK_RESET_MS = 10 * 60_000;

export interface ManagerOptions {
  /** Intervalo do relógio: 50 ms ⇒ no máximo 20 atualizações por segundo para a interface. */
  tickMs?: number;
  persistEveryMs?: number;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
  /**
   * SaaS: pausa o pregão de quem ficou este tempo sem nenhuma aba conectada (o mercado
   * simulado não anda sem ninguém olhando e o servidor não gasta CPU). Sem valor, não pausa.
   */
  idlePauseMs?: number;
  /** SaaS: máximo de pregões em andamento no servidor (os já abertos continuam). */
  maxLive?: number;
  /** SaaS: o estado emocional do checklist só é guardado com consentimento (LGPD/RGPD). */
  emotionConsent?: boolean;
}

/** Eventos que interrompem o "pular para o próximo evento". */
const SKIP_STOPS = new Set<EngineEvent['type']>([
  'fill',
  'news',
  'margin_call',
  'closeout',
  'risk',
  'forced_flatten',
  'trade_closed',
  'session_end',
]);
const SKIP_MAX_STEPS = 30 * 60;

export class SessionManager {
  private readonly live = new Map<string, LiveSession>();
  private readonly subs = new Map<string, Set<Subscriber>>();
  private readonly screen = new Map<string, ScreenTime>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly tickMs: number;
  private readonly persistEveryMs: number;
  private readonly now: () => number;
  private readonly log: (msg: string, err?: unknown) => void;
  private readonly idlePauseMs: number | null;
  private readonly maxLive: number | null;
  private readonly emotionConsent: boolean;
  /** Último instante em que o usuário tinha alguma aba conectada. */
  private readonly lastWatched = new Map<string, number>();

  constructor(
    private readonly store: Store,
    opts: ManagerOptions = {},
  ) {
    this.tickMs = opts.tickMs ?? 50;
    this.persistEveryMs = opts.persistEveryMs ?? 3000;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
    this.idlePauseMs = opts.idlePauseMs ?? null;
    this.maxLive = opts.maxLive ?? null;
    this.emotionConsent = opts.emotionConsent ?? false;
  }

  /** Reconstrói sessões em andamento a partir da seed + log de comandos (ficam pausadas). */
  async restore(): Promise<number> {
    const rows = await this.store.runningSessions();
    for (const r of rows) {
      const config = JSON.parse(r.configJson) as SessionConfig;
      const rp = config.replay
        ? await replayDayFor(this.store, r.userId, config.replay, config.seed)
        : null;
      if (config.replay && !rp) {
        this.log(`sessão ${r.id}: dataset do replay não existe mais; sessão não retomada`);
        continue;
      }
      const sim = SimSession.replay(
        config,
        JSON.parse(r.commandsJson),
        r.step,
        rp ? { day: rp.build.day } : {},
      );
      const live = this.makeLive(
        r.id,
        r.userId,
        r.accountId,
        sim,
        r.seed,
        r.openEpochMs,
        r.speed as Speed,
        r.mode,
        rp && config.replay ? replayMeta(rp, config.replay.date) : null,
        rp && config.replay ? { info: rp, date: config.replay.date } : null,
      );
      live.paused = true;
      live.plan = await this.store.getPlan(r.userId);
      live.support = await this.supportFor(r.userId, r.accountId);
      this.scan(live, true);
      live.checklists = new Map(
        Object.entries(JSON.parse(r.checklistsJson) as Record<string, Checklist>),
      );
      live.emotionOk = await this.emotionAllowed(r.userId);
      this.live.set(r.userId, live);
    }
    return rows.length;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const l of this.live.values()) if (!l.finished) await this.persist(l, true);
  }

  subscribe(userId: string, fn: Subscriber): () => void {
    let set = this.subs.get(userId);
    if (!set) this.subs.set(userId, (set = new Set()));
    set.add(fn);
    this.lastWatched.set(userId, this.now());
    const l = this.live.get(userId);
    fn(l ? this.snapshot(l) : { type: 'session.none' });
    return () => {
      set.delete(fn);
      this.lastWatched.set(userId, this.now());
    };
  }

  /** Dataset usado pelo pregão de replay em andamento (para não apagá-lo no meio). */
  liveDataset(userId: string): string | null {
    const l = this.live.get(userId);
    return l && !l.finished ? (l.sim.config.replay?.datasetId ?? null) : null;
  }

  /** Simulação viva de uma sessão (o coach usa para trades do pregão em andamento). */
  liveSim(userId: string, sessionId: string): SimSession | null {
    const l = this.live.get(userId);
    return l && !l.finished && l.id === sessionId ? l.sim : null;
  }

  private async emotionAllowed(userId: string): Promise<boolean> {
    return !this.emotionConsent || (await this.store.hasConsent(userId, 'emotional_data'));
  }

  /** Consentimento do registro emocional mudou (vale para os próximos checklists). */
  setEmotionConsent(userId: string, ok: boolean): void {
    const l = this.live.get(userId);
    if (l) l.emotionOk = !this.emotionConsent || ok;
  }

  /** Conta excluída: descarta o pregão da memória sem gravar nada. */
  dropUser(userId: string): void {
    this.live.delete(userId);
    this.subs.delete(userId);
    this.screen.delete(userId);
    this.lastWatched.delete(userId);
  }

  /** Estado do pregão em andamento, sem assinar (não conta como aba aberta). */
  liveState(userId: string): { paused: boolean; speed: Speed } | null {
    const l = this.live.get(userId);
    return l && !l.finished ? { paused: l.paused, speed: l.speed } : null;
  }

  hasLive(userId: string): boolean {
    const l = this.live.get(userId);
    return !!l && !l.finished;
  }

  async startSession(
    userId: string,
    req: {
      symbol: string;
      seed: string;
      accountId: string;
      speed: Speed;
      mode?: SessionMode;
      scenario?: SessionConfig['scenario'];
      replay?: { datasetId: string; date: string };
    },
  ): Promise<{ ok: boolean; message?: string }> {
    // replay: o instrumento é o do dataset; o dia vem das barras importadas
    let replay: ReplayInfo | null = null;
    if (req.replay) {
      try {
        replay = await replayDayFor(this.store, userId, req.replay, req.seed);
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
      if (!replay) return { ok: false, message: 'Dataset não encontrado.' };
    }
    const spec = INSTRUMENTS.find((i) => i.symbol === (replay?.symbol ?? req.symbol));
    if (!spec) return { ok: false, message: 'Instrumento desconhecido.' };
    const account = await this.store.getAccount(userId, req.accountId);
    if (!account) return { ok: false, message: 'Conta não encontrada.' };
    const current = this.live.get(userId);
    if (this.maxLive !== null && !(current && !current.finished)) {
      const running = [...this.live.values()].filter((l) => !l.finished).length;
      if (running >= this.maxLive)
        return {
          ok: false,
          message: 'Servidor no limite de pregões simultâneos. Tente de novo em alguns minutos.',
        };
    }
    if (current && !current.finished) await this.endSession(current);

    const venue = VENUES[spec.venue];
    const sessionDate = zonedDate(this.now(), venue.timeZone);
    const openEpochMs = zonedTimeToEpoch(sessionDate, venue.open, venue.timeZone);
    // o plano de trading é a fonte dos limites que a corretora aplica
    const plan = await this.store.getPlan(userId);
    const config: SessionConfig = {
      seed: req.seed,
      symbol: spec.symbol,
      accountCurrency: account.currency,
      openingBalanceMinor: await this.store.balance(account.id),
      weekToDatePnlMinor: await this.store.weekToDatePnl(account.id, sessionDate),
      risk: {
        maxDailyLossPct: plan.maxDailyLossPct,
        maxDailyLossR: plan.maxDailyLossR,
        maxWeeklyLossPct: plan.maxWeeklyLossPct,
        maxTradesPerDay: plan.maxTradesPerDay,
        pauseAfterConsecutiveLosses: plan.pauseAfterConsecutiveLosses,
        pauseMinutes: plan.pauseMinutes,
      },
      ...(req.scenario && req.scenario !== 'auto' && !replay ? { scenario: req.scenario } : {}),
      ...(replay && req.replay ? { replay: req.replay } : {}),
    };
    if (config.openingBalanceMinor <= 0)
      return {
        ok: false,
        message: 'Conta sem saldo. Faça o reset da conta para continuar treinando.',
      };
    const sim = new SimSession(config, replay ? { day: replay.build.day } : {});
    const id = `ses_${randomUUID().slice(0, 12)}`;
    await this.store.insertSession({
      id,
      userId,
      accountId: account.id,
      symbol: spec.symbol,
      seed: req.seed,
      sessionDate,
      openEpochMs,
      config,
      speed: req.speed,
      mode: req.mode ?? 'treino',
    });
    const live = this.makeLive(
      id,
      userId,
      account.id,
      sim,
      req.seed,
      openEpochMs,
      req.speed,
      req.mode ?? 'treino',
      replay && req.replay ? replayMeta(replay, req.replay.date) : null,
      replay && req.replay ? { info: replay, date: req.replay.date } : null,
    );
    live.plan = plan;
    live.support = await this.supportFor(userId, account.id);
    this.wellbeingOnStart(live);
    live.emotionOk = await this.emotionAllowed(userId);
    this.live.set(userId, live);
    // a pausa por ausência conta a partir da abertura (não de "nunca")
    if (!this.subs.get(userId)?.size) this.lastWatched.set(userId, this.now());
    this.broadcast(userId, this.snapshot(live));
    return { ok: true };
  }

  control(
    userId: string,
    action: 'pause' | 'resume' | 'speed' | 'skip' | 'bar' | 'end',
    speed?: Speed,
  ): void {
    const l = this.live.get(userId);
    if (!l || l.finished) return;
    switch (action) {
      case 'pause':
        l.paused = true;
        void this.persist(l, true);
        break;
      case 'resume':
        l.paused = false;
        break;
      case 'speed':
        if (speed) l.speed = speed;
        break;
      case 'skip':
        this.skip(l);
        break;
      case 'bar': {
        // barra a barra: avança até o início da próxima barra (intervalo do dataset ou 1 min)
        const iv = l.meta.replay?.intervalSec ?? 60;
        l.sim.advance(iv - ((l.sim.step + 1) % iv) || iv);
        this.collect(l);
        this.scan(l);
        l.carry = 0;
        break;
      }
      case 'end':
        void this.endSession(l);
        return;
    }
    l.dirty = true;
    this.flush(l);
  }

  /** Aplica um comando de ordem. Preços fora do tick são recusados antes do motor. */
  command(userId: string, msg: Extract<ClientMessage, { requestId: string }>): ServerMessage {
    const l = this.live.get(userId);
    const fail = (reason: string, message: string): ServerMessage => ({
      type: 'command.result',
      requestId: msg.requestId,
      ok: false,
      reason,
      message,
      orderIds: [],
    });
    if (!l || l.finished) return fail('no_session', 'Nenhum pregão em andamento.');
    const spec = l.sim.spec;
    const tick = (p: number | undefined): number | undefined | null =>
      p === undefined ? undefined : priceToTicksStrict(p, spec.tickSize);
    const offTick = () =>
      fail(
        'invalid_price',
        `Preço fora do tick: use múltiplos de ${spec.tickSize.toLocaleString('pt-BR', { maximumFractionDigits: 5 })}.`,
      );

    let cmd: Command;
    switch (msg.type) {
      case 'order.place': {
        const c = toEngineCommand(msg.order, tick);
        if (!c) return offTick();
        // modo disciplina: abrir posição exige checklist pré-trade
        if (
          l.plan.disciplineMode &&
          !msg.checklist &&
          opensPosition(msg.order, l.sim.snapshot().position?.qty ?? 0)
        ) {
          return fail(
            'checklist_required',
            'Modo disciplina: preencha o checklist pré-trade para abrir posição.',
          );
        }
        if (opensPosition(msg.order, l.sim.snapshot().position?.qty ?? 0)) {
          const qty =
            msg.order.kind === 'oco'
              ? Math.max(...msg.order.legs.map((x) => x.qty))
              : msg.order.qty;
          const blocked = this.wellbeingGate(l, qty);
          if (blocked) {
            this.flush(l);
            return fail('wellbeing_pause', blocked);
          }
        }
        cmd = c;
        break;
      }
      case 'order.modify': {
        const limit = tick(msg.limit);
        const stop = tick(msg.stop);
        if (limit === null || stop === null) return offTick();
        cmd = {
          type: 'modify',
          id: msg.id,
          ...(msg.qty !== undefined ? { qty: msg.qty } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(stop !== undefined ? { stop } : {}),
        };
        break;
      }
      case 'order.cancel':
        cmd = { type: 'cancel', id: msg.id };
        break;
      case 'orders.cancelAll':
        cmd = { type: 'cancel_all' };
        break;
      case 'position.flatten':
        cmd = { type: 'flatten' };
        break;
    }
    const res = l.sim.apply(cmd);
    if (res.ok && msg.type === 'order.place' && msg.checklist) {
      // o checklist vale para a(s) ordem(ns) de entrada; no bracket, a primeira é a entrada
      const ids = msg.order.kind === 'oco' ? res.orderIds : res.orderIds.slice(0, 1);
      const checklist = l.emotionOk ? msg.checklist : { ...msg.checklist, emotion: null };
      for (const id of ids) l.checklists.set(id, checklist);
      void this.persist(l, true);
    }
    this.collect(l);
    this.flush(l);
    if (l.sim.status === 'ended') void this.finalize(l);
    return {
      type: 'command.result',
      requestId: msg.requestId,
      ok: res.ok,
      ...(res.reason ? { reason: res.reason } : {}),
      orderIds: res.orderIds,
    };
  }

  /** Um passo do relógio (público para testes). */
  tick(): void {
    for (const l of this.live.values()) {
      if (l.finished) continue;
      this.trackScreen(l);
      if (
        !l.paused &&
        this.idlePauseMs !== null &&
        this.unwatchedFor(l.userId) >= this.idlePauseMs
      ) {
        l.paused = true;
        l.dirty = true;
        void this.persist(l, true);
      }
      if (!l.paused) {
        l.carry += (l.speed * this.tickMs) / 1000;
        const n = Math.floor(l.carry);
        if (n > 0) {
          l.carry -= n;
          l.sim.advance(n);
          this.collect(l);
          this.scan(l);
          l.dirty = true;
        }
      }
      this.flush(l);
      if (l.sim.status === 'ended') void this.finalize(l);
      else if (this.now() - l.lastPersist >= this.persistEveryMs) void this.persist(l);
    }
  }

  /** Há quanto tempo o usuário não tem nenhuma aba conectada (0 se tem). */
  private unwatchedFor(userId: string): number {
    if (this.subs.get(userId)?.size) return 0;
    return this.now() - (this.lastWatched.get(userId) ?? 0);
  }

  /** Avança direto até o próximo evento relevante (execução, notícia, risco) ou 30 min. */
  private skip(l: LiveSession): void {
    for (let i = 0; i < SKIP_MAX_STEPS && l.sim.status !== 'ended'; i++) {
      l.sim.advance(1);
      const evs = l.sim.drainEvents();
      l.pending.push(...evs);
      if (evs.some((e) => SKIP_STOPS.has(e.type))) break;
    }
    l.carry = 0;
    this.scan(l);
  }

  // ───────────────────────── scanner de setups (modo Treino) ─────────────────────────

  private async supportFor(userId: string, accountId: string): Promise<SupportLevel> {
    try {
      const rows = await this.store.listJournal(userId, { accountId });
      return supportLevel(
        rows.map((r) => ({
          ...r.record,
          lesson: r.lesson,
          screenshots: { entry: false, exit: false },
        })),
      ).level;
    } catch {
      return 'alto';
    }
  }

  /** Varre os minutos recém-fechados e emite os setups novos (só no Treino). */
  private scan(l: LiveSession, silent = false): void {
    if (l.mode !== 'treino') return;
    const closed = Math.floor((l.sim.step + 1) / 60);
    if (closed <= l.lastScanMinute) return;
    l.lastScanMinute = closed;
    const known = new Set(l.signals.map((x) => x.id));
    l.scanner ??= new DayScanner(l.sim.day, l.sim.spec);
    for (const g of l.scanner.advance(l.sim.step)) {
      if (known.has(g.id)) continue;
      const dto: SetupSignalDto = {
        id: g.id,
        setupId: g.setupId,
        name: g.name,
        direction: g.direction,
        step: g.step,
        time: g.time,
        trigger: g.trigger,
        stop: g.stop,
        target: g.target,
        rr: g.rr,
        text: signalText(g, l.support),
      };
      l.signals.push(dto);
      if (!silent) {
        l.extraEvents.push({
          kind: 'setup',
          step: g.step,
          tone: 'info',
          text: dto.text,
          signal: dto,
        });
        l.dirty = true;
      }
    }
  }

  // ───────────────────────────────── bem-estar ─────────────────────────────────

  private screenOf(userId: string): ScreenTime {
    let s = this.screen.get(userId);
    if (!s) {
      s = { activeMs: 0, pausedSince: null, pauseUntil: 0, pauseMessage: null };
      this.screen.set(userId, s);
    }
    return s;
  }

  private localHour(): number {
    return zonedParts(this.now(), DEFAULT_LOCAL_TIME_ZONE).hour;
  }

  private closedTrades(l: LiveSession) {
    return l.sim.trades
      .filter((t) => t.closeStep !== null)
      .map((t) => ({
        openAt: l.meta.openEpochMs + t.openStep * 1000,
        closeAt: l.meta.openEpochMs + (t.closeStep ?? t.openStep) * 1000,
        netAccountMinor: t.netAccountMinor,
        entryQty: t.entryQty,
      }));
  }

  private wellbeingEvent(l: LiveSession, text: string, tone: 'warn' | 'error' = 'warn') {
    l.extraEvents.push({ kind: 'wellbeing', step: l.sim.step, tone, text });
    l.dirty = true;
  }

  private wellbeingOnStart(l: LiveSession): void {
    const v = evaluateWellbeing({ trades: [], activeMsSinceBreak: 0, localHour: this.localHour() });
    if (v.reasons.includes('late_night') && v.message) {
      l.lateNightWarned = true;
      this.wellbeingEvent(l, v.message);
    }
  }

  /** Tempo de tela: acumula com o pregão rodando; zera depois de uma pausa real de 10 min. */
  private trackScreen(l: LiveSession): void {
    const s = this.screenOf(l.userId);
    const now = this.now();
    if (s.pauseUntil && now >= s.pauseUntil) {
      s.pauseUntil = 0;
      s.pauseMessage = null;
      s.activeMs = 0;
    }
    if (l.paused) {
      s.pausedSince ??= now;
      if (now - s.pausedSince >= BREAK_RESET_MS) s.activeMs = 0;
      return;
    }
    s.pausedSince = null;
    s.activeMs += this.tickMs;
    if (!s.pauseUntil) {
      const v = evaluateWellbeing({
        trades: [],
        activeMsSinceBreak: s.activeMs,
        localHour: this.localHour(),
      });
      if (v.pauseMinutes > 0 && v.message) {
        s.pauseUntil = now + v.pauseMinutes * 60_000;
        s.pauseMessage = v.message;
        this.wellbeingEvent(l, v.message);
      }
    }
  }

  /** Devolve a mensagem de bloqueio se a nova entrada cair numa pausa obrigatória. */
  private wellbeingGate(l: LiveSession, qty: number): string | null {
    const s = this.screenOf(l.userId);
    const now = this.now();
    if (s.pauseUntil > now) {
      const min = Math.ceil((s.pauseUntil - now) / 60_000);
      return `Pausa obrigatória: faltam ${min} min. ${s.pauseMessage ?? ''}`.trim();
    }
    const v = evaluateWellbeing({
      trades: this.closedTrades(l),
      pendingQty: qty,
      activeMsSinceBreak: s.activeMs,
      localHour: this.localHour(),
    });
    if (v.pauseMinutes > 0 && v.message) {
      s.pauseUntil = now + v.pauseMinutes * 60_000;
      s.pauseMessage = v.message;
      this.wellbeingEvent(l, v.message, 'error');
      // o evento de bem-estar já traz a explicação e os recursos de ajuda
      return `Pausa obrigatória de ${v.pauseMinutes} min antes de novas entradas.`;
    }
    if (v.reasons.includes('late_night') && !l.lateNightWarned && v.message) {
      l.lateNightWarned = true;
      this.wellbeingEvent(l, v.message);
    }
    return null;
  }

  /** Estado do bem-estar para a interface (pausa em curso e tempo de tela). */
  wellbeingStatus(userId: string): {
    pauseUntil: number | null;
    message: string | null;
    activeMinutes: number;
  } {
    const s = this.screenOf(userId);
    const active = s.pauseUntil > this.now();
    return {
      pauseUntil: active ? s.pauseUntil : null,
      message: active ? s.pauseMessage : null,
      activeMinutes: Math.floor(s.activeMs / 60_000),
    };
  }

  private async endSession(l: LiveSession): Promise<void> {
    l.sim.finish();
    this.collect(l);
    await this.finalize(l);
  }

  private async finalize(l: LiveSession): Promise<void> {
    if (l.finished) return;
    l.finished = true;
    l.paused = true;
    l.dirty = true;
    this.flush(l);
    try {
      await this.store.finishSession(l.id, l.userId, l.accountId, l.sim);
    } catch (err) {
      this.log('falha ao gravar o fim da sessão', err);
    }
  }

  private async persist(l: LiveSession, force = false): Promise<void> {
    if (l.persisting || l.finished) return;
    if (!force && this.now() - l.lastPersist < this.persistEveryMs) return;
    l.persisting = true;
    l.lastPersist = this.now();
    try {
      await this.store.saveProgress(
        l.id,
        l.sim.commandLog,
        l.sim.step,
        l.speed,
        Object.fromEntries(l.checklists),
      );
    } catch (err) {
      this.log('falha ao salvar progresso', err);
    } finally {
      l.persisting = false;
    }
  }

  private collect(l: LiveSession) {
    const evs = l.sim.drainEvents();
    if (evs.length) {
      l.pending.push(...evs);
      l.dirty = true;
    }
  }

  private makeLive(
    id: string,
    userId: string,
    accountId: string,
    sim: SimSession,
    seed: string,
    openEpochMs: number,
    speed: Speed,
    mode: SessionMode = 'treino',
    replay: SessionMetaDto['replay'] = null,
    replaySource: { info: ReplayInfo; date: string } | null = null,
  ): LiveSession {
    const spec = sim.spec;
    const p = (t: number) => Number((t * spec.tickSize).toFixed(spec.priceDecimals));
    const meta: SessionMetaDto = {
      id,
      seed,
      accountId,
      accountCurrency: sim.config.accountCurrency,
      symbol: spec.symbol,
      venueId: spec.venue,
      openEpochMs,
      totalSteps: sim.day.totalSteps,
      flattenStep: sim.snapshot().flattenStep,
      calendar: sim.day.calendar.map((e) => ({
        step: e.step,
        time: e.time,
        name: e.name,
        impact: e.impact,
      })),
      prevClose: p(sim.day.prevClose),
      prevHigh: p(sim.day.prevHigh),
      prevLow: p(sim.day.prevLow),
      mode,
      scenario: sim.config.scenario ?? 'auto',
      replay,
    };
    sim.drainEvents();
    return {
      id,
      userId,
      accountId,
      sim,
      meta,
      speed,
      paused: false,
      carry: 0,
      lastMinuteSent: Math.floor(sim.step / 60),
      sentTrades: sim.trades.length,
      sentFills: sim.fills.length,
      pending: [],
      dirty: false,
      lastPersist: this.now(),
      persisting: false,
      plan: DEFAULT_PLAN,
      history: historyFor(sim, openEpochMs, replaySource),
      checklists: new Map(),
      emotionOk: true,
      journaled: 0,
      finished: false,
      mode,
      support: 'alto',
      signals: [],
      lastScanMinute: 0,
      scanner: null,
      extraEvents: [],
      lateNightWarned: false,
    };
  }

  private snapshot(l: LiveSession): ServerMessage {
    const { sim } = l;
    const snap = sim.snapshot();
    const spec = sim.spec;
    l.lastMinuteSent = Math.floor(sim.step / 60);
    l.sentTrades = sim.trades.length;
    l.sentFills = sim.fills.length;
    return {
      type: 'session.snapshot',
      meta: l.meta,
      state: { speed: l.speed, paused: l.paused, status: sim.status },
      bars: buildBars(sim.day, 60, sim.step).map((b) => barToDto(b, spec, l.meta.openEpochMs)),
      history: historyToDto(l.history, spec),
      market: marketToDto(sim, l.meta.openEpochMs),
      orders: snap.orders.map((o) => orderToDto(o, spec)),
      position: positionToDto(snap.position, sim),
      account: snap.account,
      risk: snap.risk,
      trades: sim.trades.map((t) => tradeToDto(t, spec)),
      fills: sim.fills.map((f) => fillToDto(f, spec)),
      signals: l.signals,
    };
  }

  /** Envia uma atualização em lote se algo mudou desde a última. */
  /** Grava no diário os trades fechados desde a última vez (idempotente: upsert). */
  private journalNewTrades(l: LiveSession): void {
    const trades = l.sim.trades;
    for (; l.journaled < trades.length; l.journaled++) {
      const t = trades[l.journaled]!;
      try {
        const rec = buildJournalRecord(l.sim, t, {
          sessionId: l.id,
          accountId: l.accountId,
          seed: l.meta.seed,
          openEpochMs: l.meta.openEpochMs,
          plan: l.plan,
          checklists: l.checklists,
          history: l.history,
        });
        void this.store
          .upsertJournal(l.userId, rec)
          .catch((err) => this.log('falha ao gravar o diário', err));
      } catch (err) {
        this.log('falha ao montar o registro do diário', err);
      }
    }
  }

  private flush(l: LiveSession): void {
    this.journalNewTrades(l);
    if (!l.dirty) return;
    l.dirty = false;
    const { sim } = l;
    const spec = sim.spec;
    const snap = sim.snapshot();
    const curMinute = Math.floor(sim.step / 60);
    const bars = [];
    for (let m = Math.min(l.lastMinuteSent, curMinute); m <= curMinute; m++)
      bars.push(barToDto(barAt(sim.day, 60, m * 60, sim.step), spec, l.meta.openEpochMs));
    l.lastMinuteSent = curMinute;
    const newTrades = sim.trades.slice(l.sentTrades).map((t) => tradeToDto(t, spec));
    const newFills = sim.fills.slice(l.sentFills).map((f) => fillToDto(f, spec));
    l.sentTrades = sim.trades.length;
    l.sentFills = sim.fills.length;
    const events = [...eventsToDto(l.pending, sim), ...l.extraEvents];
    l.pending = [];
    l.extraEvents = [];
    this.broadcast(l.userId, {
      type: 'session.update',
      sessionId: l.id,
      state: { speed: l.speed, paused: l.paused, status: sim.status },
      bars,
      market: marketToDto(sim, l.meta.openEpochMs),
      orders: snap.orders.map((o) => orderToDto(o, spec)),
      position: positionToDto(snap.position, sim),
      account: snap.account,
      risk: snap.risk,
      newTrades,
      newFills,
      events,
    });
  }

  private broadcast(userId: string, msg: ServerMessage) {
    for (const fn of this.subs.get(userId) ?? []) {
      try {
        fn(msg);
      } catch (err) {
        this.log('falha ao enviar mensagem', err);
      }
    }
  }
}

type TickFn = (p: number | undefined) => number | undefined | null;

function toSingle(o: SingleOrderDto, tick: TickFn): SingleOrderInput | null {
  const limit = tick(o.limit);
  const stop = tick(o.stop);
  if (limit === null || stop === null) return null;
  return {
    side: o.side,
    type: o.type,
    qty: o.qty,
    tif: o.tif,
    ...(limit !== undefined ? { limit } : {}),
    ...(stop !== undefined ? { stop } : {}),
    ...(o.trail ? { trail: o.trail } : {}),
  };
}

/** DTO (preços decimais) → comando do motor (ticks). null se algum preço estiver fora do tick. */
export function toEngineCommand(order: PlaceOrderDto, tick: TickFn): Command | null {
  switch (order.kind) {
    case 'single': {
      const s = toSingle(order, tick);
      return s ? { type: 'place', order: s } : null;
    }
    case 'oco': {
      const a = toSingle(order.legs[0], tick);
      const b = toSingle(order.legs[1], tick);
      return a && b ? { type: 'oco', legs: [a, b] } : null;
    }
    case 'bracket': {
      const entry = tick(order.entryPrice);
      const stop = tick(order.stop);
      const target = tick(order.target);
      if (
        entry === null ||
        stop === null ||
        target === null ||
        stop === undefined ||
        target === undefined
      )
        return null;
      return {
        type: 'bracket',
        bracket: {
          side: order.side,
          qty: order.qty,
          entry: { type: order.entryType, ...(entry !== undefined ? { price: entry } : {}) },
          stop,
          target,
          tif: order.tif,
        },
      };
    }
  }
}

/** A ordem abre ou aumenta posição? (lado igual ao da posição, ou posição zerada; OCO: qualquer perna). */
export function opensPosition(order: PlaceOrderDto, posQty: number): boolean {
  const opens = (side: 'buy' | 'sell', qty: number) => {
    const dir = side === 'buy' ? 1 : -1;
    return posQty === 0 || Math.sign(posQty) === dir || qty > Math.abs(posQty);
  };
  if (order.kind === 'oco') return order.legs.some((l) => opens(l.side, l.qty));
  return opens(order.side, order.qty);
}
