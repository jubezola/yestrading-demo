import { getSetup, type Currency, type JournalRecord, type TradingPlan } from '@yestrading/shared';
import type { MarketContext } from './context';
import type { MissedSummary } from './missed';
import type { CounterfactualResult } from './counterfactual';
import {
  DETECTOR_LABELS,
  detectErrors,
  type DetectorConfig,
  type DetectorId,
  type Finding,
  type TradeFacts,
} from './detectors';

const SYMBOL: Record<Currency, string> = { BRL: 'R$', EUR: '€', USD: 'US$' };

export function fmtNum(x: number, d = 2): string {
  return x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });
}

export function fmtMoney(minor: number, currency: Currency): string {
  const v = (minor / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${SYMBOL[currency]} ${v}`;
}

export function fmtR(r: number): string {
  return `${r > 0 ? '+' : ''}${fmtNum(r)}R`;
}

/** Fatos completos de um trade para a análise pós-trade. */
export interface AnalysisInput extends TradeFacts {
  trade: JournalRecord;
  exitContext: MarketContext | null;
  counterfactuals: CounterfactualResult[];
  /** Horários de entrada e saída no pregão (HH:MM). */
  entryTime: string;
  exitTime: string;
}

export interface PostTradeAnalysis {
  journalId: string;
  tradeId: string;
  headline: string;
  good: string[];
  bad: string[];
  /** Realizado bruto ÷ MFE (só em vencedores com R; null nos demais). */
  exitEfficiency: number | null;
  entryContext: MarketContext | null;
  findings: Finding[];
  counterfactuals: CounterfactualResult[];
  /** Texto pronto (modo só regras), montado por templates a partir dos números acima. */
  text: string;
}

const DIR = { long: 'compra', short: 'venda' } as const;

/** Análise pós-trade por regras: o que deu certo, o que deu errado, eficiência e contrafactuais. */
export function analyzeTrade(
  input: AnalysisInput,
  plan: TradingPlan,
  history: readonly TradeFacts[] = [],
  cfg?: DetectorConfig,
): PostTradeAnalysis {
  const t = input.trade;
  const cur = t.accountCurrency;
  // detectores que dependem da sequência (revenge) precisam dos vizinhos
  const all = [...history.filter((h) => h.trade.id !== t.id), input];
  const findings = detectErrors(all, plan, cfg).filter((f) => f.journalIds.at(-1) === t.id);
  const good: string[] = [];
  const bad = findings.map((f) => f.detail);

  const eff =
    t.grossR !== null && t.grossR > 0 && t.mfeR !== null && t.mfeR > 0
      ? Math.round((t.grossR / t.mfeR) * 100) / 100
      : null;

  if (t.initialStop !== null && !findings.some((f) => f.detector.startsWith('stop')))
    good.push(`Stop definido na entrada (${fmtNum(t.initialStop, 5)}) e mantido.`);
  if (t.violations.length === 0) good.push('Todas as regras do plano em ✓ na entrada.');
  if (t.closeReason === 'target') good.push('Saída no alvo planejado.');
  if (t.closeReason === 'stop' && t.r !== null && t.r >= -1.1)
    good.push(`Perda contida no stop (${fmtR(t.r)}).`);
  if (eff !== null && eff >= 0.6 && t.netAccountMinor > 0)
    good.push(`Capturou ${fmtNum(eff * 100, 0)}% do movimento a favor.`);
  if (t.setupId && plan.setups.includes(t.setupId))
    good.push(`Setup do playbook: ${getSetup(t.setupId)?.name ?? t.setupId}.`);

  const result =
    t.r !== null
      ? `${fmtR(t.r)} (${fmtMoney(t.netAccountMinor, cur)})`
      : fmtMoney(t.netAccountMinor, cur);
  const headline = `${t.tradeId} · ${DIR[t.direction]} de ${t.entryQty} ${t.symbol} às ${input.entryTime}, saída às ${input.exitTime}: ${result}.`;

  const lines: string[] = [headline];
  const ctx = input.context;
  if (ctx) {
    const parts = [`tendência de 1 min ${ctx.trend}`, `5 min ${ctx.higherTfTrend}`];
    if (ctx.vwapDistAtr !== null)
      parts.push(
        `${ctx.aboveVwap ? 'acima' : 'abaixo'} da VWAP (${fmtNum(Math.abs(ctx.vwapDistAtr))} ATR)`,
      );
    if (ctx.atr !== null) parts.push(`ATR ${fmtNum(ctx.atr, 4)}`);
    if (ctx.relVolume !== null) parts.push(`volume relativo ${fmtNum(ctx.relVolume)}`);
    lines.push(`Contexto na entrada (${ctx.timeBucket}): ${parts.join(', ')}.`);
  }
  if (eff !== null)
    lines.push(
      `Eficiência da saída: ${fmtNum(eff * 100, 0)}% (realizado bruto ${fmtR(t.grossR!)} ÷ MFE ${fmtR(t.mfeR!)}); MAE ${fmtR(t.maeR ?? 0)}.`,
    );
  if (good.length) lines.push('Deu certo:', ...good.map((g) => `• ${g}`));
  if (bad.length) lines.push('A melhorar:', ...bad.map((b) => `• ${b}`));
  const cfs = input.counterfactuals.filter((c) => c.applicable);
  if (cfs.length) {
    lines.push('E se…');
    for (const c of cfs)
      lines.push(
        `• ${c.label}: saída às ${c.exitTime} (${c.exitReason}) a ${fmtNum(c.exitPrice!, 5)} → ${
          c.r !== null ? fmtR(c.r) : fmtMoney(c.netAccountMinor!, cur)
        } (${c.deltaAccountMinor! >= 0 ? '+' : ''}${fmtMoney(c.deltaAccountMinor!, cur)} contra o real).`,
      );
  }

  return {
    journalId: t.id,
    tradeId: t.tradeId,
    headline,
    good,
    bad,
    exitEfficiency: eff,
    entryContext: ctx,
    findings,
    counterfactuals: input.counterfactuals,
    text: lines.join('\n'),
  };
}

/** O que fazer amanhã para cada tipo de erro (foco único e acionável). */
export const FOCUS: Record<DetectorId, string> = {
  no_stop: 'Toda entrada sai com stop na boleta (bracket). Sem stop, não envie.',
  stop_moved_away: 'Stop só se move a favor. Se o preço chegou nele, a ideia estava errada.',
  stop_removed: 'Nunca cancele o stop com posição aberta; se quiser sair, zere.',
  risk_above_plan: 'Use o tamanho sugerido pela boleta: risco no máximo o do plano.',
  revenge: 'Depois de uma perda, espere 5 minutos e refaça o checklist antes de nova entrada.',
  overtrading: 'Limite o dia aos trades do plano e só opere setups A+.',
  off_playbook: 'Opere só os setups do plano e registre o setup no checklist.',
  chase:
    'Espere o pullback: não entre a mais de 1,5 ATR da EMA 21 nem depois de barra de expansão.',
  early_exit: 'Deixe o alvo trabalhar: saia no alvo ou no stop, não no medo.',
  held_loser: 'Respeite o stop inicial: não dê "mais tempo" ao perdedor.',
  averaging_down: 'Não aumente posição perdedora; só adicione a favor, com stop ajustado.',
  counter_trend: 'Opere a favor da tendência do 5 min, ou espere a estrutura virar.',
  lunch_window: 'Evite o horário de almoço: inclua a janela no plano.',
  pre_event: 'Fique fora alguns minutos antes de eventos do calendário.',
  near_close: 'Pare de abrir posições perto da zeragem.',
  plan_violation: 'Só envie quando o checklist estiver todo em ✓.',
};

export interface DebriefError {
  detector: DetectorId;
  label: string;
  count: number;
  costR: number;
  costAccountMinor: number;
  costKind: Finding['costKind'];
  tradeIds: string[];
  journalIds: string[];
}

export interface Debrief {
  period: string;
  n: number;
  netAccountMinor: number;
  totalR: number;
  winRate: number | null;
  adherenceRate: number | null;
  topErrors: DebriefError[];
  strength: string | null;
  focus: string | null;
  /** Setups do plano que apareceram e não foram operados (null: não calculado). */
  missed: MissedSummary | null;
  text: string;
}

/** Debrief do dia ou da semana: 3 erros mais caros, 1 ponto forte e 1 foco para amanhã. */
export function buildDebrief(
  period: string,
  facts: readonly TradeFacts[],
  plan: TradingPlan,
  currency: Currency,
  cfg?: DetectorConfig,
  missed: MissedSummary | null = null,
): Debrief {
  const trades = facts.map((f) => f.trade);
  const n = trades.length;
  if (!n) {
    const text = [`${period}: nenhum trade fechado no período.`, ...missedLines(missed)].join('\n');
    return {
      period,
      n,
      netAccountMinor: 0,
      totalR: 0,
      winRate: null,
      adherenceRate: null,
      topErrors: [],
      strength: null,
      focus: null,
      missed,
      text,
    };
  }
  const findings = detectErrors(facts, plan, cfg);
  const agg = new Map<DetectorId, DebriefError>();
  for (const f of findings) {
    const e = agg.get(f.detector) ?? {
      detector: f.detector,
      label: DETECTOR_LABELS[f.detector],
      count: 0,
      costR: 0,
      costAccountMinor: 0,
      costKind: f.costKind,
      tradeIds: [],
      journalIds: [],
    };
    e.count++;
    e.costR = Math.round((e.costR + f.costR) * 100) / 100;
    e.costAccountMinor += f.costAccountMinor;
    for (const id of f.tradeIds) if (!e.tradeIds.includes(id)) e.tradeIds.push(id);
    for (const id of f.journalIds) if (!e.journalIds.includes(id)) e.journalIds.push(id);
    agg.set(f.detector, e);
  }
  const topErrors = [...agg.values()]
    .filter((e) => e.costR > 0 || e.costAccountMinor > 0)
    .sort(
      (a, b) => b.costR - a.costR || b.costAccountMinor - a.costAccountMinor || b.count - a.count,
    )
    .slice(0, 3);

  const net = trades.reduce((a, t) => a + t.netAccountMinor, 0);
  const rs = trades.flatMap((t) => (t.r === null ? [] : [t.r]));
  const totalR = Math.round(rs.reduce((a, r) => a + r, 0) * 100) / 100;
  const winRate = trades.filter((t) => t.netAccountMinor > 0).length / n;
  const adherenceRate = trades.filter((t) => t.violations.length === 0).length / n;

  const strengths: string[] = [];
  const stopIssues = findings.some((f) =>
    ['no_stop', 'stop_removed', 'stop_moved_away'].includes(f.detector),
  );
  if (!stopIssues)
    strengths.push(`Respeitou o stop nos ${n} trades: nenhum sem stop, afastado ou removido.`);
  if (adherenceRate >= 0.8)
    strengths.push(
      `${fmtNum(adherenceRate * 100, 0)}% dos trades com todas as regras do plano em ✓.`,
    );
  const bySetup = new Map<string, number[]>();
  for (const t of trades)
    if (t.setupId && t.r !== null) bySetup.set(t.setupId, [...(bySetup.get(t.setupId) ?? []), t.r]);
  const bestSetup = [...bySetup.entries()]
    .map(([id, xs]) => ({ id, n: xs.length, sum: xs.reduce((a, b) => a + b, 0) }))
    .filter((s) => s.sum > 0)
    .sort((a, b) => b.sum - a.sum)[0];
  if (bestSetup)
    strengths.push(
      `O setup ${getSetup(bestSetup.id)?.name ?? bestSetup.id} rendeu ${fmtR(Math.round(bestSetup.sum * 100) / 100)} em ${bestSetup.n} trade(s).`,
    );
  const best = [...trades].filter((t) => t.r !== null).sort((a, b) => b.r! - a.r!)[0];
  if (best && best.r! > 0) strengths.push(`Melhor trade: ${best.tradeId} com ${fmtR(best.r!)}.`);

  const strength = strengths[0] ?? null;
  const focus = topErrors[0] ? FOCUS[topErrors[0].detector] : null;

  const lines = [
    `${period}: ${n} trade(s), resultado ${fmtMoney(net, currency)}${rs.length ? ` (${fmtR(totalR)})` : ''}, acerto ${fmtNum(winRate * 100, 0)}%, aderência ao plano ${fmtNum(adherenceRate * 100, 0)}%.`,
  ];
  if (topErrors.length) {
    lines.push('Erros mais caros:');
    topErrors.forEach((e, i) =>
      lines.push(
        `${i + 1}. ${e.label} (${e.count}×, ${e.tradeIds.join(', ')}): ${
          e.costKind === 'oportunidade' ? 'deixou de ganhar' : 'custou'
        } ${fmtNum(e.costR)}R / ${fmtMoney(e.costAccountMinor, currency)}.`,
      ),
    );
  } else lines.push('Nenhum erro com custo detectado.');
  if (strength) lines.push(`Ponto forte: ${strength}`);
  lines.push(...missedLines(missed));
  lines.push(`Foco para amanhã: ${focus ?? 'manter o processo; repita o que funcionou.'}`);
  return {
    period,
    n,
    netAccountMinor: net,
    totalR,
    winRate,
    adherenceRate,
    topErrors,
    strength,
    focus,
    missed,
    text: lines.join('\n'),
  };
}

/** Linhas do debrief sobre setups não operados: saldo inteiro, para não premiar o retrovisor. */
function missedLines(m: MissedSummary | null): string[] {
  if (!m || !m.count) return [];
  const parts = [`${m.hits} bateram o alvo`, `${m.stops} pararam no stop`];
  if (m.open) parts.push(`${m.open} ficaram em aberto`);
  const closed = m.hits + m.stops;
  const total = closed ? `. Operar todos teria dado ${fmtR(m.netR)} (sem custos)` : '';
  return [
    `Oportunidades não operadas: ${m.count} setup(s) do seu plano apareceram sem você operar; ${parts.join(', ')}${total}. Não é para pegar todos: confira se o critério estava claro na hora.`,
  ];
}
