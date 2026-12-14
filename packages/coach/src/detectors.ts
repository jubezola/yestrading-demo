import {
  VIOLATION_LABELS,
  getSetup,
  type JournalRecord,
  type TradingPlan,
  type Violation,
} from '@yestrading/shared';
import type { MarketContext } from './context';
import type { TradeTrace } from './trace';

export const DETECTORS = [
  'no_stop',
  'stop_moved_away',
  'stop_removed',
  'risk_above_plan',
  'revenge',
  'overtrading',
  'off_playbook',
  'chase',
  'early_exit',
  'held_loser',
  'averaging_down',
  'counter_trend',
  'lunch_window',
  'pre_event',
  'near_close',
  'plan_violation',
] as const;
export type DetectorId = (typeof DETECTORS)[number];

export const DETECTOR_LABELS: Record<DetectorId, string> = {
  no_stop: 'Entrada sem stop',
  stop_moved_away: 'Stop afastado depois da entrada',
  stop_removed: 'Stop removido com a posição aberta',
  risk_above_plan: 'Risco acima do plano',
  revenge: 'Revenge trade',
  overtrading: 'Overtrading',
  off_playbook: 'Fora do playbook',
  chase: 'Entrada perseguida (FOMO)',
  early_exit: 'Saída cedo de um vencedor',
  held_loser: 'Segurou o perdedor',
  averaging_down: 'Preço médio em perdedor',
  counter_trend: 'Contra a tendência do tempo gráfico maior',
  lunch_window: 'Operou no almoço',
  pre_event: 'Entrou minutos antes de um evento',
  near_close: 'Entrou perto da zeragem',
  plan_violation: 'Enviou fora do plano',
};

/** Limiares configuráveis dos detectores. */
export interface DetectorConfig {
  /** Nova entrada até N min depois de uma perda. */
  revengeMinutes: number;
  /** Distância da entrada à EMA 21, em ATR, acima da qual a entrada é "perseguida". */
  chaseAtr: number;
  /** Amplitude da barra anterior, em ATR, que caracteriza expansão. */
  expansionAtr: number;
  /** Vencedor que capturou menos que esta fração do MFE (com MFE ≥ 1R). */
  earlyExitCapture: number;
  /** Perdedor que durou mais que N × a duração mediana dos vencedores. */
  holdLoserRatio: number;
  /** Janela antes de um evento, em minutos. */
  preEventMinutes: number;
  /** Minutos antes da zeragem considerados "perto do fechamento". */
  nearCloseMinutes: number;
}

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  revengeMinutes: 5,
  chaseAtr: 1.5,
  expansionAtr: 2,
  earlyExitCapture: 0.4,
  holdLoserRatio: 2,
  preEventMinutes: 5,
  nearCloseMinutes: 20,
};

export type DetectorTrade = Pick<
  JournalRecord,
  | 'id'
  | 'sessionId'
  | 'tradeId'
  | 'symbol'
  | 'direction'
  | 'openAt'
  | 'closeAt'
  | 'durationSec'
  | 'entryQty'
  | 'initialStop'
  | 'netAccountMinor'
  | 'riskAccountMinor'
  | 'r'
  | 'grossR'
  | 'mfeR'
  | 'setupId'
  | 'violations'
  | 'reason'
  | 'stopAddedLate'
>;

/** Trade com os fatos calculados pelo motor (contexto na entrada e rastro de stops/adições). */
export interface TradeFacts {
  trade: DetectorTrade;
  context: MarketContext | null;
  trace: TradeTrace | null;
}

export interface Finding {
  detector: DetectorId;
  label: string;
  /** Trades envolvidos (id do diário `sessão:trade`). */
  journalIds: string[];
  tradeIds: string[];
  severity: 'alta' | 'média' | 'baixa';
  /** Explicação com os números que dispararam o detector. */
  detail: string;
  /** Custo realizado (perda) ou de oportunidade, em R e na moeda da conta. */
  costKind: 'realizado' | 'oportunidade' | 'nenhum';
  costR: number;
  costAccountMinor: number;
  facts: Record<string, number | string | null>;
}

const fmt = (x: number, d = 2) =>
  x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });
const lossR = (t: DetectorTrade) => (t.r !== null && t.r < 0 ? -t.r : 0);
const lossMinor = (t: DetectorTrade) => (t.netAccountMinor < 0 ? -t.netAccountMinor : 0);
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Violações do plano que já têm detector próprio (não repetir em "Enviou fora do plano"). */
const COVERED: Violation[] = ['no_stop', 'risk_above_plan', 'over_max_trades', 'setup_not_in_plan'];

/**
 * Roda todos os detectores sobre uma lista de trades (qualquer ordem). Só usa números
 * já calculados pelo motor; nada é inventado.
 */
export function detectErrors(
  facts: readonly TradeFacts[],
  plan: TradingPlan,
  cfg: DetectorConfig = DEFAULT_DETECTOR_CONFIG,
): Finding[] {
  const list = [...facts].sort((a, b) => a.trade.openAt - b.trade.openAt);
  const out: Finding[] = [];
  const add = (
    f: TradeFacts | TradeFacts[],
    detector: DetectorId,
    severity: Finding['severity'],
    detail: string,
    cost: { kind: Finding['costKind']; r: number; minor: number },
    extra: Finding['facts'] = {},
  ) => {
    const fs = Array.isArray(f) ? f : [f];
    out.push({
      detector,
      label: DETECTOR_LABELS[detector],
      journalIds: fs.map((x) => x.trade.id),
      tradeIds: fs.map((x) => x.trade.tradeId),
      severity,
      detail,
      costKind: cost.kind,
      costR: Math.round(cost.r * 100) / 100,
      costAccountMinor: Math.round(cost.minor),
      facts: extra,
    });
  };
  const realized = (t: DetectorTrade) => ({
    kind: 'realizado' as const,
    r: lossR(t),
    minor: lossMinor(t),
  });
  const winnerDurations = list
    .filter((f) => f.trade.netAccountMinor > 0)
    .map((f) => f.trade.durationSec);
  const medWin = median(winnerDurations);

  for (const f of list) {
    const t = f.trade;
    const ctx = f.context;
    if (t.initialStop === null)
      add(
        f,
        'no_stop',
        'alta',
        `${t.tradeId} entrou sem stop: sem risco definido, não há R.`,
        realized(t),
        {
          resultadoMinor: t.netAccountMinor,
        },
      );

    for (const c of f.trace?.stopChanges ?? []) {
      if (c.removed)
        add(
          f,
          'stop_removed',
          'alta',
          `${t.tradeId} ficou sem stop com a posição aberta.`,
          realized(t),
          {
            passo: c.step,
          },
        );
      else if (c.away)
        add(
          f,
          'stop_moved_away',
          'alta',
          `${t.tradeId} afastou o stop depois da entrada, aumentando o risco.`,
          realized(t),
          { passo: c.step },
        );
    }

    if (t.violations.includes('risk_above_plan'))
      add(
        f,
        'risk_above_plan',
        'alta',
        `${t.tradeId} arriscou acima de ${fmt(plan.riskPerTradePct * 100)}% do patrimônio.`,
        realized(t),
        { riscoMinor: t.riskAccountMinor },
      );

    if (t.setupId === null || !plan.setups.includes(t.setupId))
      add(
        f,
        'off_playbook',
        'média',
        t.setupId === null
          ? `${t.tradeId} não tem setup do playbook registrado.`
          : `${t.tradeId} usou o setup "${getSetup(t.setupId)?.name ?? t.setupId}", fora do plano.`,
        realized(t),
      );

    const others = t.violations.filter((v) => !COVERED.includes(v));
    if (others.length)
      add(
        f,
        'plan_violation',
        'média',
        `${t.tradeId} foi enviado com ${others.length} regra(s) do plano em ✗: ${others
          .map((v) => VIOLATION_LABELS[v])
          .join('; ')}.`,
        realized(t),
        { violacoes: others.length },
      );

    if (ctx && ctx.atr !== null && ctx.ema21 !== null) {
      const dist = Math.abs(ctx.price - ctx.ema21) / ctx.atr;
      const sameSide = t.direction === 'long' ? ctx.price > ctx.ema21 : ctx.price < ctx.ema21;
      const expansion = ctx.lastBarRangeAtr !== null && ctx.lastBarRangeAtr >= cfg.expansionAtr;
      if ((sameSide && dist >= cfg.chaseAtr) || expansion)
        add(
          f,
          'chase',
          'média',
          expansion
            ? `${t.tradeId} entrou logo depois de uma barra de ${fmt(ctx.lastBarRangeAtr!)} ATR (expansão).`
            : `${t.tradeId} entrou a ${fmt(dist)} ATR da EMA 21, esticado na direção do movimento.`,
          realized(t),
          { distanciaEmaAtr: Math.round(dist * 100) / 100, barraAnteriorAtr: ctx.lastBarRangeAtr },
        );

      const against =
        (t.direction === 'long' && ctx.higherTfTrend === 'baixa') ||
        (t.direction === 'short' && ctx.higherTfTrend === 'alta');
      if (against)
        add(
          f,
          'counter_trend',
          'média',
          `${t.tradeId} foi ${t.direction === 'long' ? 'comprado' : 'vendido'} com o 5 min em tendência de ${ctx.higherTfTrend}.`,
          realized(t),
          { tendencia5m: ctx.higherTfTrend },
        );
    }

    if (ctx) {
      if (ctx.timeBucket === 'almoço')
        add(
          f,
          'lunch_window',
          'baixa',
          `${t.tradeId} entrou às ${ctx.time}, no horário de almoço (liquidez menor).`,
          realized(t),
          {
            hora: ctx.time,
          },
        );
      if (ctx.nextEvent && ctx.nextEvent.minutes <= cfg.preEventMinutes)
        add(
          f,
          'pre_event',
          'média',
          `${t.tradeId} entrou ${ctx.nextEvent.minutes} min antes de "${ctx.nextEvent.name}" (${ctx.nextEvent.time}).`,
          realized(t),
          { minutosAteEvento: ctx.nextEvent.minutes },
        );
      if (ctx.minutesToFlatten <= cfg.nearCloseMinutes)
        add(
          f,
          'near_close',
          'baixa',
          `${t.tradeId} entrou a ${ctx.minutesToFlatten} min da zeragem.`,
          realized(t),
          { minutosAteZeragem: ctx.minutesToFlatten },
        );
    }

    if (
      t.netAccountMinor > 0 &&
      t.mfeR !== null &&
      t.grossR !== null &&
      t.mfeR >= 1 &&
      t.grossR / t.mfeR < cfg.earlyExitCapture
    ) {
      const capture = t.grossR / t.mfeR;
      const target = Math.min(t.mfeR, plan.minRR);
      const oppR = Math.max(0, target - t.grossR);
      add(
        f,
        'early_exit',
        'média',
        `${t.tradeId} saiu com ${fmt(t.grossR)}R brutos de um movimento que chegou a ${fmt(t.mfeR)}R (capturou ${fmt(capture * 100, 0)}%).`,
        {
          kind: 'oportunidade',
          r: oppR,
          minor: t.riskAccountMinor ? oppR * t.riskAccountMinor : 0,
        },
        { capturaPct: Math.round(capture * 100), mfeR: t.mfeR, rBruto: t.grossR },
      );
    }

    if (
      t.netAccountMinor < 0 &&
      winnerDurations.length >= 3 &&
      t.durationSec > cfg.holdLoserRatio * medWin
    )
      add(
        f,
        'held_loser',
        'média',
        `${t.tradeId} ficou ${fmt(t.durationSec / 60, 1)} min no prejuízo; seus vencedores duram em mediana ${fmt(medWin / 60, 1)} min.`,
        realized(t),
        {
          duracaoMin: Math.round(t.durationSec / 6) / 10,
          medianaVencedoresMin: Math.round(medWin / 6) / 10,
        },
      );

    const under = f.trace?.adds.filter((a) => a.underwater) ?? [];
    if (under.length)
      add(
        f,
        'averaging_down',
        'alta',
        `${t.tradeId} aumentou a posição ${under.length} vez(es) com o trade no prejuízo.`,
        realized(t),
        { aumentos: under.length },
      );
  }

  // revenge: nova entrada logo depois de uma perda, na mesma sessão
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1]!.trade;
    const cur = list[i]!;
    const t = cur.trade;
    if (prev.sessionId !== t.sessionId || prev.netAccountMinor >= 0) continue;
    const gapMin = (t.openAt - prev.closeAt) / 60000;
    if (gapMin < 0 || gapMin > cfg.revengeMinutes) continue;
    const bigger = t.entryQty > prev.entryQty;
    add(
      [list[i - 1]!, cur],
      'revenge',
      bigger ? 'alta' : 'média',
      `${t.tradeId} entrou ${fmt(gapMin, 1)} min depois da perda em ${prev.tradeId}` +
        (bigger ? `, com tamanho maior (${t.entryQty} contra ${prev.entryQty}).` : '.'),
      realized(t),
      { minutosDepoisDaPerda: Math.round(gapMin * 10) / 10, tamanhoMaior: bigger ? 'sim' : 'não' },
    );
  }

  // overtrading: trades além do limite do plano na mesma sessão
  if (plan.maxTradesPerDay !== null) {
    const bySession = new Map<string, TradeFacts[]>();
    for (const f of list)
      bySession.set(f.trade.sessionId, [...(bySession.get(f.trade.sessionId) ?? []), f]);
    for (const fs of bySession.values()) {
      if (fs.length <= plan.maxTradesPerDay) continue;
      const extra = fs.slice(plan.maxTradesPerDay);
      add(
        extra,
        'overtrading',
        'média',
        `${fs.length} trades no pregão; o plano permite ${plan.maxTradesPerDay}.`,
        {
          kind: 'realizado',
          r: extra.reduce((a, f) => a + lossR(f.trade), 0),
          minor: extra.reduce((a, f) => a + lossMinor(f.trade), 0),
        },
        { trades: fs.length, limite: plan.maxTradesPerDay },
      );
    }
  }
  return out;
}
