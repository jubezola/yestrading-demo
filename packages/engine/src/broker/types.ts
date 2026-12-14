import type { CostSpec, Currency, FxConfig, Scenario } from '@yestrading/shared';
import type { CalendarEvent } from '../market/calendar';

export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop';
export type Tif = 'day' | 'ioc';
export type OrderStatus = 'held' | 'working' | 'triggered' | 'filled' | 'cancelled' | 'rejected';
export type OrderRole = 'single' | 'entry' | 'stop' | 'target' | 'oco';

export type Trail = { mode: 'ticks'; distance: number } | { mode: 'atr'; mult: number };

/** Ordem simples. Preços sempre em ticks inteiros. */
export interface SingleOrderInput {
  side: Side;
  type: OrderType;
  qty: number;
  limit?: number;
  stop?: number;
  trail?: Trail;
  tif?: Tif;
}

export interface BracketInput {
  side: Side;
  qty: number;
  entry: { type: 'market' | 'limit' | 'stop'; price?: number };
  stop: number;
  target: number;
  tif?: Tif;
}

export type Command =
  | { type: 'place'; order: SingleOrderInput }
  | { type: 'bracket'; bracket: BracketInput }
  | { type: 'oco'; legs: [SingleOrderInput, SingleOrderInput] }
  | { type: 'modify'; id: string; qty?: number; limit?: number; stop?: number }
  | { type: 'cancel'; id: string }
  | { type: 'cancel_all' }
  | { type: 'flatten' };

export interface LoggedCommand {
  step: number;
  cmd: Command;
}

export type RejectReason =
  | 'invalid_qty'
  | 'invalid_price'
  | 'stop_wrong_side'
  | 'bracket_geometry'
  | 'insufficient_margin'
  | 'market_closed'
  | 'risk_locked'
  | 'risk_paused'
  | 'max_trades'
  | 'max_qty'
  | 'unknown_order'
  | 'not_modifiable'
  | 'atr_unavailable';

export const REJECT_MESSAGES: Record<RejectReason, string> = {
  invalid_qty: 'Quantidade inválida.',
  invalid_price: 'Preço inválido ou fora do tick.',
  stop_wrong_side: 'Stop do lado errado do preço atual.',
  bracket_geometry: 'Stop e alvo precisam ficar em lados opostos da entrada.',
  insufficient_margin: 'Margem insuficiente para essa quantidade.',
  market_closed: 'Fora do pregão ou na janela de zeragem: só ordens que reduzem posição.',
  risk_locked: 'Limite de perda atingido: novas entradas bloqueadas até o próximo pregão.',
  risk_paused: 'Pausa obrigatória após perdas seguidas.',
  max_trades: 'Número máximo de trades do dia atingido.',
  max_qty: 'Quantidade acima do tamanho máximo permitido.',
  unknown_order: 'Ordem não encontrada ou já encerrada.',
  not_modifiable: 'Essa ordem não pode ser modificada.',
  atr_unavailable: 'ATR ainda indisponível: aguarde alguns minutos de pregão.',
};

export interface Order {
  id: string;
  side: Side;
  type: OrderType;
  qty: number;
  filled: number;
  limit?: number;
  stop?: number;
  trail?: Trail;
  /** Melhor preço desde a ativação do trailing. */
  trailAnchor?: number;
  tif: Tif;
  status: OrderStatus;
  role: OrderRole;
  bracketId?: string;
  ocoGroup?: string;
  reduceOnly: boolean;
  createdStep: number;
  updatedStep: number;
  /** Preço médio de execução, em ticks. */
  avgFill: number | null;
  commissionPaid: number;
  cancelReason?: string;
}

export type FillSource =
  'order' | 'stop' | 'target' | 'flatten' | 'flatten_eod' | 'closeout' | 'session_end';

export interface Fill {
  id: string;
  orderId: string | null;
  step: number;
  side: Side;
  qty: number;
  /** Preço em ticks. */
  price: number;
  liquidity: 'maker' | 'taker';
  /** Corretagem e emolumentos, em unidades mínimas da moeda do instrumento. */
  commission: number;
  exchangeFee: number;
  source: FillSource;
  tradeId: string;
}

export type CloseReason =
  'stop' | 'target' | 'manual' | 'flatten' | 'flatten_eod' | 'closeout' | 'session_end';

export interface Trade {
  id: string;
  direction: 'long' | 'short';
  openStep: number;
  closeStep: number | null;
  entryQty: number;
  exitQty: number;
  /** Preço médio de entrada e saída, em ticks (pode ser fracionário). */
  avgEntry: number;
  avgExit: number | null;
  initialStop: number | null;
  initialTarget: number | null;
  /** Stop colocado depois de alguns segundos (detector do coach). */
  stopAddedLate: boolean;
  /** Resultado bruto e custos na moeda do instrumento (unidades mínimas). */
  grossMinor: number;
  costsMinor: number;
  /** Resultado líquido na moeda da conta, já com câmbio (soma dos lançamentos do trade). */
  netAccountMinor: number;
  /** Risco inicial na moeda do instrumento: |entrada − stop| × valor do tick × quantidade. */
  riskMinor: number | null;
  /** Resultado líquido em R (null sem stop). */
  r: number | null;
  grossR: number | null;
  /** Excursões máximas contra (≤ 0) e a favor (≥ 0), em ticks por unidade. */
  mae: number;
  mfe: number;
  maxQty: number;
  closeReason: CloseReason | null;
  fillIds: string[];
}

export interface RiskLimits {
  /** Perda diária máxima, fração do saldo de abertura (0.02 = 2%). */
  maxDailyLossPct: number | null;
  /** Perda diária máxima em R (soma dos R dos trades). */
  maxDailyLossR: number | null;
  maxWeeklyLossPct: number | null;
  maxTradesPerDay: number | null;
  maxQty: number | null;
  pauseAfterConsecutiveLosses: number | null;
  pauseMinutes: number;
}

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxDailyLossPct: 0.02,
  maxDailyLossR: 3,
  maxWeeklyLossPct: 0.05,
  maxTradesPerDay: 10,
  maxQty: null,
  pauseAfterConsecutiveLosses: 3,
  pauseMinutes: 15,
};

export type RiskStatus = 'ok' | 'paused' | 'locked';

export interface RiskState {
  status: RiskStatus;
  reason: 'daily_loss' | 'daily_loss_r' | 'weekly_loss' | 'consecutive_losses' | null;
  pausedUntil: number | null;
  tradesToday: number;
  consecutiveLosses: number;
  dailyR: number;
}

export interface SessionConfig {
  seed: string;
  symbol: string;
  accountCurrency: Currency;
  /** Saldo da conta no início do pregão, em unidades mínimas. */
  openingBalanceMinor: number;
  /** Resultado das sessões anteriores desta semana (moeda da conta), para o limite semanal. */
  weekToDatePnlMinor?: number;
  risk?: Partial<RiskLimits>;
  costs?: Partial<CostSpec>;
  fx?: FxConfig;
  /** Proteção de saldo negativo. Padrão: ligada para CFD. */
  negativeBalanceProtection?: boolean;
  /** Cenário pronto do pregão (padrão: "auto"). Faz parte do determinismo: entra no replay. */
  scenario?: Scenario;
  /**
   * Replay de dados reais (CSV importado). O dia vem de fora (`opts.day`), montado das barras
   * do dataset com a seed: o servidor guarda as barras para reconstruir a sessão.
   */
  replay?: { datasetId: string; date: string };
}

export type SessionStatus = 'open' | 'closing' | 'ended';

export type EngineEvent =
  | { type: 'order'; step: number; order: Order }
  | { type: 'reject'; step: number; reason: RejectReason; message: string; orderId?: string }
  | { type: 'fill'; step: number; fill: Fill }
  | { type: 'trade_closed'; step: number; trade: Trade }
  | { type: 'news'; step: number; event: CalendarEvent }
  | { type: 'margin_call'; step: number; marginLevel: number }
  | { type: 'closeout'; step: number; marginLevel: number }
  | { type: 'risk'; step: number; risk: RiskState }
  | { type: 'forced_flatten'; step: number }
  | { type: 'negative_balance_protection'; step: number; amountMinor: number }
  | { type: 'session_end'; step: number };

export interface CommandResult {
  ok: boolean;
  orderIds: string[];
  reason?: RejectReason;
}
