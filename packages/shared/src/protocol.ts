import { z } from 'zod';
import { SCENARIOS, SESSION_MODES, setupSignalSchema } from './training';
import { checklistSchema } from './plan';

/** Versão do contrato WS/HTTP. Mudança incompatível => incrementar. */
export const PROTOCOL_VERSION = 3;

export const SPEEDS = [1, 2, 5, 10, 60] as const;
export type Speed = (typeof SPEEDS)[number];

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  name: z.literal('yestrading-server'),
  version: z.string(),
  protocol: z.literal(PROTOCOL_VERSION),
  uptimeMs: z.number().nonnegative(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

// ─────────────────────────── entradas do cliente ───────────────────────────

const side = z.enum(['buy', 'sell']);
const tif = z.enum(['day', 'ioc']);
const price = z.number().positive().finite();
const qty = z.number().int().min(1).max(1_000_000);
const requestId = z.string().min(1).max(40);

export const trailSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('ticks'), distance: z.number().int().min(1).max(100_000) }),
  z.object({ mode: z.literal('atr'), mult: z.number().positive().max(20) }),
]);

export const singleOrderSchema = z.object({
  kind: z.literal('single'),
  side,
  type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'trailing_stop']),
  qty,
  limit: price.optional(),
  stop: price.optional(),
  trail: trailSchema.optional(),
  tif: tif.default('day'),
});
export type SingleOrderDto = z.infer<typeof singleOrderSchema>;

export const bracketOrderSchema = z.object({
  kind: z.literal('bracket'),
  side,
  qty,
  entryType: z.enum(['market', 'limit', 'stop']),
  entryPrice: price.optional(),
  stop: price,
  target: price,
  tif: tif.default('day'),
});
export type BracketOrderDto = z.infer<typeof bracketOrderSchema>;

export const ocoOrderSchema = z.object({
  kind: z.literal('oco'),
  legs: z.tuple([singleOrderSchema, singleOrderSchema]),
});

export const placeOrderSchema = z.discriminatedUnion('kind', [
  singleOrderSchema,
  bracketOrderSchema,
  ocoOrderSchema,
]);
export type PlaceOrderDto = z.infer<typeof placeOrderSchema>;

export const sessionStartSchema = z.object({
  type: z.literal('session.start'),
  symbol: z.string().min(1).max(12),
  seed: z.string().trim().min(1).max(40),
  accountId: z.string().min(1).max(40),
  speed: z.union(
    SPEEDS.map((s) => z.literal(s)) as [z.ZodLiteral<1>, z.ZodLiteral<2>, ...z.ZodLiteral<Speed>[]],
  ),
  mode: z.enum(SESSION_MODES).default('treino'),
  scenario: z.enum(SCENARIOS).default('auto'),
  /** Replay de um dia de dados importados (CSV) em vez do mercado sintético. */
  replay: z
    .object({
      datasetId: z.string().regex(/^dat_[a-z0-9-]{1,20}$/),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .optional(),
});

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), id: z.string().min(1).max(64) }),
  sessionStartSchema,
  z.object({
    type: z.literal('session.control'),
    action: z.enum(['pause', 'resume', 'speed', 'skip', 'bar', 'end']),
    speed: z
      .union(
        SPEEDS.map((s) => z.literal(s)) as [
          z.ZodLiteral<1>,
          z.ZodLiteral<2>,
          ...z.ZodLiteral<Speed>[],
        ],
      )
      .optional(),
  }),
  z.object({
    type: z.literal('order.place'),
    requestId,
    order: placeOrderSchema,
    /** Checklist pré-trade (obrigatório para abrir posição no modo disciplina). */
    checklist: checklistSchema.optional(),
  }),
  z.object({
    type: z.literal('order.modify'),
    requestId,
    id: z.string().min(1).max(20),
    qty: qty.optional(),
    limit: price.optional(),
    stop: price.optional(),
  }),
  z.object({ type: z.literal('order.cancel'), requestId, id: z.string().min(1).max(20) }),
  z.object({ type: z.literal('orders.cancelAll'), requestId }),
  z.object({ type: z.literal('position.flatten'), requestId }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ClientMessageInput = z.input<typeof clientMessageSchema>;

// ─────────────────────────── saídas do servidor ────────────────────────────

const nullableNum = z.number().nullable();

export const orderDtoSchema = z.object({
  id: z.string(),
  side,
  type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'trailing_stop']),
  qty: z.number(),
  filled: z.number(),
  limit: z.number().optional(),
  stop: z.number().optional(),
  tif,
  status: z.enum(['held', 'working', 'triggered', 'filled', 'cancelled', 'rejected']),
  role: z.enum(['single', 'entry', 'stop', 'target', 'oco']),
  bracketId: z.string().optional(),
  ocoGroup: z.string().optional(),
  reduceOnly: z.boolean(),
  avgFill: nullableNum,
  createdStep: z.number(),
});
export type OrderDto = z.infer<typeof orderDtoSchema>;

export const fillDtoSchema = z.object({
  id: z.string(),
  orderId: z.string().nullable(),
  step: z.number(),
  side,
  qty: z.number(),
  price: z.number(),
  liquidity: z.enum(['maker', 'taker']),
  commission: z.number(),
  exchangeFee: z.number(),
  source: z.string(),
  tradeId: z.string(),
});
export type FillDto = z.infer<typeof fillDtoSchema>;

export const tradeDtoSchema = z.object({
  id: z.string(),
  direction: z.enum(['long', 'short']),
  openStep: z.number(),
  closeStep: nullableNum,
  entryQty: z.number(),
  exitQty: z.number(),
  avgEntry: z.number(),
  avgExit: nullableNum,
  initialStop: nullableNum,
  initialTarget: nullableNum,
  stopAddedLate: z.boolean(),
  grossMinor: z.number(),
  costsMinor: z.number(),
  netAccountMinor: z.number(),
  riskMinor: nullableNum,
  r: nullableNum,
  grossR: nullableNum,
  maePoints: z.number(),
  mfePoints: z.number(),
  maeR: nullableNum,
  mfeR: nullableNum,
  maxQty: z.number(),
  closeReason: z.string().nullable(),
});
export type TradeDto = z.infer<typeof tradeDtoSchema>;

export const positionDtoSchema = z.object({
  qty: z.number(),
  avgPrice: z.number(),
  unrealizedMinor: z.number(),
  unrealizedAccountMinor: z.number(),
  tradeId: z.string(),
  r: nullableNum,
  maePoints: z.number(),
  mfePoints: z.number(),
  stop: nullableNum,
  target: nullableNum,
});
export type PositionDto = z.infer<typeof positionDtoSchema>;

export const accountDtoSchema = z.object({
  currency: z.enum(['BRL', 'EUR', 'USD']),
  openingMinor: z.number(),
  cashMinor: z.number(),
  equityMinor: z.number(),
  dailyPnlMinor: z.number(),
  marginUsedMinor: z.number(),
  freeMarginMinor: z.number(),
  marginLevel: nullableNum,
});
export type AccountDto = z.infer<typeof accountDtoSchema>;

export const riskDtoSchema = z.object({
  status: z.enum(['ok', 'paused', 'locked']),
  reason: z.string().nullable(),
  pausedUntil: nullableNum,
  tradesToday: z.number(),
  consecutiveLosses: z.number(),
  dailyR: z.number(),
});
export type RiskDto = z.infer<typeof riskDtoSchema>;

/** Barra com tempo em segundos UTC (formato do gráfico). */
export const barDtoSchema = z.object({
  time: z.number(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
});
export type BarDto = z.infer<typeof barDtoSchema>;

/**
 * Velas de pregões anteriores por tempo gráfico (stack 1D/4H/15m/5m), para o gráfico e a leitura
 * de tendência logo na abertura. Sintético: derivado da seed; replay: dias reais do dataset.
 */
export const historyDtoSchema = z.object({
  source: z.enum(['synthetic', 'replay']),
  bars: z.object({
    '1D': z.array(barDtoSchema),
    '4H': z.array(barDtoSchema),
    '15m': z.array(barDtoSchema),
    '5m': z.array(barDtoSchema),
  }),
});
export type HistoryDto = z.infer<typeof historyDtoSchema>;

const levelSchema = z.object({ price: z.number(), size: z.number() });

export const marketDtoSchema = z.object({
  step: z.number(),
  /** Hora simulada do pregão, epoch ms. */
  time: z.number(),
  last: z.number(),
  bid: z.number(),
  ask: z.number(),
  bids: z.array(levelSchema),
  asks: z.array(levelSchema),
});
export type MarketDto = z.infer<typeof marketDtoSchema>;

export const sessionEventSchema = z.object({
  kind: z.enum([
    'fill',
    'reject',
    'news',
    'margin_call',
    'closeout',
    'risk',
    'forced_flatten',
    'trade_closed',
    'protection',
    'session_end',
    'setup',
    'wellbeing',
  ]),
  step: z.number(),
  tone: z.enum(['info', 'success', 'warn', 'error']),
  text: z.string(),
  signal: setupSignalSchema.optional(),
});
export type SessionEventDto = z.infer<typeof sessionEventSchema>;

export const sessionMetaSchema = z.object({
  id: z.string(),
  seed: z.string(),
  accountId: z.string(),
  accountCurrency: z.enum(['BRL', 'EUR', 'USD']),
  symbol: z.string(),
  venueId: z.string(),
  openEpochMs: z.number(),
  totalSteps: z.number(),
  flattenStep: z.number(),
  calendar: z.array(
    z.object({
      step: z.number(),
      time: z.string(),
      name: z.string(),
      impact: z.enum(['high', 'medium']),
    }),
  ),
  prevClose: z.number(),
  prevHigh: z.number(),
  prevLow: z.number(),
  mode: z.enum(SESSION_MODES),
  scenario: z.enum(SCENARIOS),
  /** Replay: nome do dataset, dia e intervalo das barras (null = mercado sintético). */
  replay: z
    .object({
      name: z.string(),
      date: z.string(),
      intervalSec: z.number(),
      dataEndStep: z.number(),
    })
    .nullable(),
});
export type SessionMetaDto = z.infer<typeof sessionMetaSchema>;

const sessionStateSchema = z.object({
  speed: z.number(),
  paused: z.boolean(),
  status: z.enum(['open', 'closing', 'ended']),
});

export const sessionSnapshotSchema = z.object({
  type: z.literal('session.snapshot'),
  meta: sessionMetaSchema,
  state: sessionStateSchema,
  bars: z.array(barDtoSchema),
  /** Pregões anteriores por tempo gráfico (enviado só no snapshot: não muda durante a sessão). */
  history: historyDtoSchema,
  market: marketDtoSchema,
  orders: z.array(orderDtoSchema),
  position: positionDtoSchema.nullable(),
  account: accountDtoSchema,
  risk: riskDtoSchema,
  trades: z.array(tradeDtoSchema),
  fills: z.array(fillDtoSchema),
  /** Sinais do scanner já emitidos (só no modo Treino). */
  signals: z.array(setupSignalSchema),
});
export type SessionSnapshotMsg = z.infer<typeof sessionSnapshotSchema>;

export const sessionUpdateSchema = z.object({
  type: z.literal('session.update'),
  sessionId: z.string(),
  state: sessionStateSchema,
  /** Barras de 1 min alteradas desde a última atualização (a última pode estar incompleta). */
  bars: z.array(barDtoSchema),
  market: marketDtoSchema,
  orders: z.array(orderDtoSchema),
  position: positionDtoSchema.nullable(),
  account: accountDtoSchema,
  risk: riskDtoSchema,
  newTrades: z.array(tradeDtoSchema),
  newFills: z.array(fillDtoSchema),
  events: z.array(sessionEventSchema),
});
export type SessionUpdateMsg = z.infer<typeof sessionUpdateSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocol: z.literal(PROTOCOL_VERSION),
    serverTime: z.number(),
  }),
  z.object({
    type: z.literal('heartbeat'),
    serverTime: z.number(),
    seq: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('pong'), id: z.string().max(64), serverTime: z.number() }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({ type: z.literal('session.none') }),
  sessionSnapshotSchema,
  sessionUpdateSchema,
  z.object({
    type: z.literal('command.result'),
    requestId: z.string(),
    ok: z.boolean(),
    reason: z.string().optional(),
    message: z.string().optional(),
    orderIds: z.array(z.string()),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

// ───────────────────────────────── REST ────────────────────────────────────

export const accountSummarySchema = z.object({
  id: z.string(),
  currency: z.enum(['BRL', 'EUR', 'USD']),
  initialMinor: z.number(),
  balanceMinor: z.number(),
  createdAt: z.number(),
});
export type AccountSummary = z.infer<typeof accountSummarySchema>;

export const resetAccountSchema = z.object({
  initialMinor: z.number().int().min(100_00).max(100_000_000_00).optional(),
});
