import {
  DEFAULT_PLAN,
  type JournalRecord,
  type SetupId,
  type TradingPlan,
} from '@yestrading/shared';
import { detectErrors, type DetectorId, type TradeFacts } from './detectors';
import { computeMetrics } from './metrics';
import { mean } from './stats';

const fmt = (x: number, d = 2) =>
  x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });
const pctTxt = (x: number, d = 0) => `${fmt(x * 100, d)}%`;

// ───────────────────────────── semáforo de prontidão ─────────────────────────────

export type Light = 'vermelho' | 'amarelo' | 'verde';

export interface ReadinessItem {
  id: string;
  label: string;
  ok: boolean;
  value: string;
}

export interface Readiness {
  light: Light;
  criteria: ReadinessItem[];
  /** Critérios de parada (qualquer um acionado deixa o semáforo vermelho). */
  stops: ReadinessItem[];
  headline: string;
  guidance: string[];
}

export const READINESS_RULES = {
  minTrades: 200,
  idealTrades: '300–500',
  minAdherence: 0.9,
  maxDrawdownR: 15,
  stopDrawdownPct: 0.2,
} as const;

const STRESS_EMOTIONS = new Set(['anxious', 'tired', 'revenge', 'fomo']);

/**
 * Semáforo de prontidão para o dinheiro real. Nunca promete nada: só diz se os números do
 * simulador atingem o mínimo que o próprio guia exige para considerar uma conta micro.
 */
export function readiness(
  records: readonly JournalRecord[],
  startingEquityMinor: number,
): Readiness {
  const n = records.length;
  const m = n ? computeMetrics(records, { startingEquityMinor }) : null;
  const adherence = n ? records.filter((r) => r.violations.length === 0).length / n : 0;
  const exp = m && Number.isFinite(m.expectancyR) ? m.expectancyR : null;
  const ciLow = m?.ci95?.[0] ?? null;
  const t = m?.significance.t ?? NaN;
  const significant = exp !== null && exp > 0 && ((ciLow !== null && ciLow > 0) || t >= 2);
  const dd = m?.maxDrawdownR ?? 0;

  const criteria: ReadinessItem[] = [
    {
      id: 'sample',
      label: `Pelo menos ${READINESS_RULES.minTrades} trades no simulador (ideal ${READINESS_RULES.idealTrades})`,
      ok: n >= READINESS_RULES.minTrades,
      value: `${n} trades`,
    },
    {
      id: 'expectancy',
      label: 'Expectativa positiva depois de custos, com IC95% acima de 0 ou t ≥ 2',
      ok: significant,
      value:
        exp === null
          ? 'sem trades com R'
          : `${fmt(exp)}R por trade${ciLow !== null ? `, IC95% a partir de ${fmt(ciLow)}R` : ''}${Number.isFinite(t) ? `, t = ${fmt(t)}` : ''}`,
    },
    {
      id: 'adherence',
      label: `Aderência ao plano de ${pctTxt(READINESS_RULES.minAdherence)} ou mais`,
      ok: n > 0 && adherence >= READINESS_RULES.minAdherence,
      value: n ? pctTxt(adherence) : '—',
    },
    {
      id: 'drawdown',
      label: `Drawdown máximo de até ${READINESS_RULES.maxDrawdownR}R (ideal 10R)`,
      ok: n > 0 && dd <= READINESS_RULES.maxDrawdownR,
      value: `${fmt(dd)}R`,
    },
  ];

  const last50 = records.slice(-50);
  const recentAdh = last50.length
    ? last50.filter((r) => r.violations.length === 0).length / last50.length
    : 1;
  const last30 = records.slice(-30);
  const stressShare = last30.length
    ? last30.filter((r) => r.emotion && STRESS_EMOTIONS.has(r.emotion)).length / last30.length
    : 0;
  const ddPct = m?.maxDrawdownPct ?? 0;
  const stops: ReadinessItem[] = [
    {
      id: 'drawdown_pct',
      label: `Drawdown de ${pctTxt(READINESS_RULES.stopDrawdownPct)} da conta ou mais`,
      ok: ddPct >= READINESS_RULES.stopDrawdownPct,
      value: pctTxt(ddPct, 1),
    },
    {
      id: 'negative_after_200',
      label: 'Expectativa negativa depois de mais de 200 trades',
      ok: n >= 200 && exp !== null && exp < 0,
      value: exp === null ? '—' : `${fmt(exp)}R em ${n} trades`,
    },
    {
      id: 'violations',
      label: 'Violações repetidas do plano (aderência abaixo de 70% nos últimos 50 trades)',
      ok: last50.length >= 20 && recentAdh < 0.7,
      value: last50.length ? pctTxt(recentAdh) : '—',
    },
    {
      id: 'stress',
      label:
        'Estado emocional de risco (ansioso, cansado, FOMO ou vingança) em 40% ou mais dos últimos 30 trades',
      ok: last30.length >= 10 && stressShare >= 0.4,
      value: last30.length ? pctTxt(stressShare) : '—',
    },
  ];

  const stopped = stops.some((s) => s.ok);
  const all = criteria.every((c) => c.ok);
  const light: Light = stopped
    ? 'vermelho'
    : all
      ? 'verde'
      : n >= 30 && exp !== null && exp > 0 && adherence >= 0.8
        ? 'amarelo'
        : 'vermelho';
  const headline = stopped
    ? 'Critério de parada acionado: pare, volte ao plano e revise o processo antes de continuar.'
    : light === 'verde'
      ? 'Os números do simulador atingem o mínimo. Isso não garante nada no dinheiro real.'
      : light === 'amarelo'
        ? 'No caminho: expectativa positiva e boa aderência, mas ainda faltam critérios.'
        : 'Ainda não: continue no simulador até cumprir todos os critérios.';
  const guidance = [
    'Mesmo com o semáforo verde: conta micro (1 contrato, micro futuros ou o menor CFD), risco de no máximo 0,5% por trade e limites rígidos.',
    'Pare se a conta cair 20–25%, se a expectativa ficar negativa depois de 200+ trades, se violar o plano repetidamente, se o trading afetar sono, relações ou finanças, ou se sentir vontade de pedir dinheiro emprestado para operar.',
    'Investir em fundos de índice no longo prazo é um resultado legítimo — e, segundo a evidência, o melhor para a maioria das pessoas.',
  ];
  return { light, criteria, stops, headline, guidance };
}

// ─────────────────────────────────── bem-estar ───────────────────────────────────

export type WellbeingReason = 'revenge_chain' | 'size_after_losses' | 'long_session' | 'late_night';

export interface WellbeingInput {
  /** Trades fechados do pregão em andamento, em ordem (tempos do relógio da sessão). */
  trades: ReadonlyArray<Pick<JournalRecord, 'openAt' | 'closeAt' | 'netAccountMinor' | 'entryQty'>>;
  /** Quantidade da nova entrada, se a avaliação for para uma ordem. */
  pendingQty?: number;
  /** Tempo de tela desde a última pausa (relógio real). */
  activeMsSinceBreak: number;
  /** Hora local do usuário (0–23). */
  localHour: number;
}

export interface WellbeingVerdict {
  /** Pausa obrigatória em minutos de relógio real (0 = sem pausa). */
  pauseMinutes: number;
  reasons: WellbeingReason[];
  message: string | null;
}

export const WELLBEING_RULES = {
  revengeMinutes: 5,
  revengeChain: 2,
  sizeAfterLosses: 2,
  maxActiveMinutes: 120,
  breakMinutes: 10,
  pauseMinutes: 15,
} as const;

export const HELP_RESOURCES =
  'Se o trading está a afetar o seu sono, as suas finanças ou o seu humor, procure ajuda: em Portugal, os serviços do ICAD (antigo SICAD); no Brasil, os CAPS e os Jogadores Anônimos.';

/** Padrões de jogo durante o pregão → pausa obrigatória e mensagem cuidadosa. */
export function evaluateWellbeing(input: WellbeingInput): WellbeingVerdict {
  const reasons: WellbeingReason[] = [];
  let pause = 0;
  const ts = input.trades;
  // vingança em cadeia: entradas seguidas logo depois de perdas
  let chain = 0;
  for (let i = 1; i < ts.length; i++) {
    const prev = ts[i - 1]!;
    const gap = (ts[i]!.openAt - prev.closeAt) / 60000;
    if (prev.netAccountMinor < 0 && gap >= 0 && gap <= WELLBEING_RULES.revengeMinutes) chain++;
    else chain = 0;
  }
  if (chain >= WELLBEING_RULES.revengeChain) {
    reasons.push('revenge_chain');
    pause = Math.max(pause, WELLBEING_RULES.pauseMinutes);
  }
  // aumento de tamanho depois de perdas seguidas
  const tail = ts.slice(-WELLBEING_RULES.sizeAfterLosses);
  if (
    input.pendingQty !== undefined &&
    tail.length === WELLBEING_RULES.sizeAfterLosses &&
    tail.every((t) => t.netAccountMinor < 0) &&
    input.pendingQty > tail.at(-1)!.entryQty
  ) {
    reasons.push('size_after_losses');
    pause = Math.max(pause, WELLBEING_RULES.pauseMinutes);
  }
  if (input.activeMsSinceBreak >= WELLBEING_RULES.maxActiveMinutes * 60_000) {
    reasons.push('long_session');
    pause = Math.max(pause, WELLBEING_RULES.breakMinutes);
  }
  if (input.localHour >= 0 && input.localHour < 5) reasons.push('late_night');

  const parts: string[] = [];
  if (reasons.includes('revenge_chain'))
    parts.push('Várias entradas logo depois de perdas: esse é o padrão de "recuperar" o prejuízo.');
  if (reasons.includes('size_after_losses'))
    parts.push(
      'Aumentar o tamanho depois de perdas seguidas é um dos sinais mais claros de risco.',
    );
  if (reasons.includes('long_session'))
    parts.push(`Você está há mais de ${WELLBEING_RULES.maxActiveMinutes / 60} h sem pausa.`);
  if (reasons.includes('late_night')) parts.push('É madrugada: operar cansado piora as decisões.');
  const message = parts.length
    ? `${parts.join(' ')} ${pause ? `Pausa de ${pause} min: levante-se, beba água, volte ao plano.` : 'Considere encerrar por hoje.'} ${HELP_RESOURCES}`
    : null;
  return { pauseMinutes: pause, reasons, message };
}

// ───────────────────────────────── score de processo ─────────────────────────────────

export interface ProcessScore {
  score: number;
  n: number;
  /** Componentes de 0 a 1. */
  adherence: number;
  risk: number;
  discipline: number;
}

const DISCIPLINE_ERRORS: DetectorId[] = [
  'revenge',
  'overtrading',
  'averaging_down',
  'chase',
  'held_loser',
];
const RISK_ERRORS: DetectorId[] = ['no_stop', 'stop_moved_away', 'stop_removed', 'risk_above_plan'];

/** Score de processo de 0 a 100: 50 aderência, 30 risco, 20 disciplina. Ignora o lucro. */
export function processScore(facts: readonly TradeFacts[], plan: TradingPlan): ProcessScore | null {
  const n = facts.length;
  if (!n) return null;
  const findings = detectErrors(facts, plan);
  const byTrade = (ids: DetectorId[]) =>
    new Set(findings.filter((f) => ids.includes(f.detector)).flatMap((f) => f.journalIds));
  const adherence = facts.filter((f) => f.trade.violations.length === 0).length / n;
  const riskBad = byTrade(RISK_ERRORS);
  const risk = facts.filter((f) => !riskBad.has(f.trade.id)).length / n;
  const discBad = byTrade(DISCIPLINE_ERRORS);
  const discipline = facts.filter((f) => !discBad.has(f.trade.id)).length / n;
  const score = Math.round(50 * adherence + 30 * risk + 20 * discipline);
  return { score, n, adherence, risk, discipline };
}

// ─────────────────────────────── conquistas (só disciplina) ───────────────────────────────

export interface Achievement {
  id: string;
  label: string;
  description: string;
  earned: boolean;
  progress: string;
  earnedAt: number | null;
}

/** Conquistas só por disciplina: nada de recompensa por lucro. */
export function achievements(facts: readonly TradeFacts[], plan: TradingPlan): Achievement[] {
  const list = [...facts].sort((a, b) => a.trade.closeAt - b.trade.closeAt);
  const findings = detectErrors(list, plan);
  const stopBad = new Set(
    findings
      .filter((f) => ['no_stop', 'stop_moved_away', 'stop_removed'].includes(f.detector))
      .flatMap((f) => f.journalIds),
  );
  const out: Achievement[] = [];
  const streakGoal = (
    id: string,
    label: string,
    description: string,
    goal: number,
    ok: (f: TradeFacts) => boolean,
  ) => {
    let cur = 0;
    let best = 0;
    let at: number | null = null;
    for (const f of list) {
      cur = ok(f) ? cur + 1 : 0;
      if (cur > best) best = cur;
      if (at === null && cur >= goal) at = f.trade.closeAt;
    }
    out.push({
      id,
      label,
      description,
      earned: at !== null,
      progress: `${Math.min(best, goal)}/${goal} (atual: ${cur})`,
      earnedAt: at,
    });
  };

  const firstChecklist = list.find((f) => f.trade.reason !== null);
  out.push({
    id: 'checklist_first',
    label: 'Primeiro checklist',
    description: 'Primeiro trade com checklist pré-trade preenchido.',
    earned: !!firstChecklist,
    progress: firstChecklist ? '1/1' : '0/1',
    earnedAt: firstChecklist?.trade.closeAt ?? null,
  });
  streakGoal(
    'plan_10',
    '10 no plano',
    '10 trades seguidos com todas as regras do plano em ✓.',
    10,
    (f) => f.trade.violations.length === 0,
  );
  streakGoal(
    'stop_20',
    'Stop respeitado 20×',
    '20 trades seguidos com stop na entrada, sem afastar nem remover.',
    20,
    (f) => f.trade.initialStop !== null && !f.trade.stopAddedLate && !stopBad.has(f.trade.id),
  );

  const sessions = new Map<string, TradeFacts[]>();
  for (const f of list)
    sessions.set(f.trade.sessionId, [...(sessions.get(f.trade.sessionId) ?? []), f]);
  const clean = [...sessions.values()].filter((fs) =>
    fs.every((f) => f.trade.violations.length === 0),
  );
  for (const goal of [5, 10]) {
    const done = clean[goal - 1];
    out.push({
      id: `clean_sessions_${goal}`,
      label: `${goal} sessões limpas`,
      description: `${goal} pregões sem nenhuma violação do plano.`,
      earned: !!done,
      progress: `${Math.min(clean.length, goal)}/${goal}`,
      earnedAt: done ? Math.max(...done.map((f) => f.trade.closeAt)) : null,
    });
  }
  const sample = list[99];
  out.push({
    id: 'sample_100',
    label: 'Amostra de 100',
    description: '100 trades registrados no diário: o começo de uma amostra que diz alguma coisa.',
    earned: !!sample,
    progress: `${Math.min(list.length, 100)}/100`,
    earnedAt: sample?.trade.closeAt ?? null,
  });
  return out;
}

// ─────────────────────────────────────── drills ───────────────────────────────────────

export const DRILLS = [
  {
    id: 'orb_10',
    name: '10 trades de ORB',
    description:
      'Faça 10 trades do setup ORB dentro do plano (checklist com o setup ORB e regras em ✓).',
    target: 10,
  },
  {
    id: 'limit_only',
    name: 'Sessão só com ordens limite',
    description: 'Um pregão encerrado com pelo menos 3 trades, todos com entrada por ordem limite.',
    target: 1,
  },
  {
    id: 'no_first_5',
    name: 'Zero trades nos primeiros 5 min',
    description: '3 pregões com pelo menos 1 trade e nenhuma entrada nos primeiros 5 minutos.',
    target: 3,
  },
  {
    id: 'stop_20',
    name: 'Respeitar o stop 20 vezes seguidas',
    description: '20 trades seguidos com stop na entrada, sem afastar nem remover.',
    target: 20,
  },
] as const;
export type DrillId = (typeof DRILLS)[number]['id'];

export interface DrillProgress {
  id: DrillId;
  done: number;
  target: number;
  completed: boolean;
}

/** Progresso de um drill com os trades feitos desde que ele foi iniciado. */
export function drillProgress(
  id: DrillId,
  facts: readonly TradeFacts[],
  plan: TradingPlan,
  finishedSessions: ReadonlySet<string>,
): DrillProgress {
  const drill = DRILLS.find((d) => d.id === id)!;
  const list = [...facts].sort((a, b) => a.trade.closeAt - b.trade.closeAt);
  const sessions = new Map<string, TradeFacts[]>();
  for (const f of list)
    sessions.set(f.trade.sessionId, [...(sessions.get(f.trade.sessionId) ?? []), f]);
  let done = 0;
  switch (id) {
    case 'orb_10':
      done = list.filter(
        (f) => f.trade.setupId === 'orb' && f.trade.violations.length === 0,
      ).length;
      break;
    case 'limit_only':
      done = [...sessions.entries()].filter(
        ([sid, fs]) =>
          finishedSessions.has(sid) &&
          fs.length >= 3 &&
          fs.every((f) => f.trace?.entryOrderType === 'limit'),
      ).length;
      break;
    case 'no_first_5':
      done = [...sessions.entries()].filter(
        ([sid, fs]) =>
          finishedSessions.has(sid) &&
          fs.every((f) => f.context !== null && f.context.minutesFromOpen >= 5),
      ).length;
      break;
    case 'stop_20': {
      const bad = new Set(
        detectErrors(list, plan)
          .filter((f) => ['no_stop', 'stop_moved_away', 'stop_removed'].includes(f.detector))
          .flatMap((f) => f.journalIds),
      );
      for (const f of list)
        done =
          f.trade.initialStop !== null && !f.trade.stopAddedLate && !bad.has(f.trade.id)
            ? done + 1
            : 0;
      break;
    }
  }
  return {
    id,
    done: Math.min(done, drill.target),
    target: drill.target,
    completed: done >= drill.target,
  };
}

// ─────────────────────────────── desafio de mesa proprietária ───────────────────────────────

export interface PropChallengeConfig {
  accountId: string;
  startedAt: number;
  startBalanceMinor: number;
  /** Meta, perda diária máxima e drawdown máximo, em fração do saldo inicial. */
  targetPct: number;
  dailyLossPct: number;
  maxDrawdownPct: number;
}

export interface PropChallengeResult {
  status: 'em andamento' | 'aprovado' | 'reprovado';
  reason: string;
  trades: number;
  days: number;
  pnlMinor: number;
  worstDayMinor: number;
  maxDrawdownMinor: number;
}

/** Números divulgados pela Topstep (2025), citados no guia: a realidade do setor. */
export const PROP_REALITY =
  'Na Topstep em 2025, 16,8% das avaliações foram aprovadas, 33,3% dos financiados receberam algum pagamento e menos de 1% chegou a uma conta real. As empresas ganham sobretudo com as taxas de avaliação. Aqui é simulado e sem taxa.';

/** Avalia o desafio com os trades da conta desde o início (agrupados pelo dia do pregão). */
export function evaluatePropChallenge(
  cfg: PropChallengeConfig,
  trades: ReadonlyArray<Pick<JournalRecord, 'closeAt' | 'netAccountMinor'> & { day: string }>,
): PropChallengeResult {
  const list = [...trades].sort((a, b) => a.closeAt - b.closeAt);
  const target = cfg.targetPct * cfg.startBalanceMinor;
  const dailyLimit = cfg.dailyLossPct * cfg.startBalanceMinor;
  const ddLimit = cfg.maxDrawdownPct * cfg.startBalanceMinor;
  let pnl = 0;
  let peak = 0;
  let maxDd = 0;
  const byDay = new Map<string, number>();
  let status: PropChallengeResult['status'] = 'em andamento';
  let reason = `Meta de ${pctTxt(cfg.targetPct, 1)} sem perder ${pctTxt(cfg.dailyLossPct, 1)} num dia nem ${pctTxt(cfg.maxDrawdownPct, 1)} desde o pico.`;
  for (const t of list) {
    pnl += t.netAccountMinor;
    peak = Math.max(peak, pnl);
    maxDd = Math.max(maxDd, peak - pnl);
    const day = (byDay.get(t.day) ?? 0) + t.netAccountMinor;
    byDay.set(t.day, day);
    if (-day >= dailyLimit) {
      status = 'reprovado';
      reason = `Perda de ${fmt(-day / 100)} no dia ${t.day}: passou do limite diário.`;
      break;
    }
    if (peak - pnl >= ddLimit) {
      status = 'reprovado';
      reason = 'Drawdown desde o pico passou do limite.';
      break;
    }
    if (pnl >= target) {
      status = 'aprovado';
      reason = 'Meta atingida sem violar os limites.';
      break;
    }
  }
  return {
    status,
    reason,
    trades: list.length,
    days: byDay.size,
    pnlMinor: pnl,
    worstDayMinor: Math.min(0, ...byDay.values()),
    maxDrawdownMinor: maxDd,
  };
}

// ───────────────────────────────── apoio que diminui ─────────────────────────────────

export type SupportLevel = 'alto' | 'médio' | 'baixo';

/** Quanto melhor o processo, menos o coach interfere (explicações mais curtas no Treino). */
export function supportLevel(records: readonly JournalRecord[]): {
  level: SupportLevel;
  reason: string;
} {
  const last = records.slice(-50);
  if (last.length < 30)
    return { level: 'alto', reason: `Só ${last.length} trades recentes: o coach explica tudo.` };
  const adh = last.filter((r) => r.violations.length === 0).length / last.length;
  const rs = last.flatMap((r) => (r.r === null ? [] : [r.r]));
  const exp = rs.length ? mean(rs) : 0;
  if (adh < 0.8)
    return {
      level: 'alto',
      reason: `Aderência de ${pctTxt(adh)} nos últimos ${last.length} trades.`,
    };
  if (records.length >= 100 && adh >= 0.9 && exp > 0)
    return {
      level: 'baixo',
      reason: `Aderência de ${pctTxt(adh)} e expectativa de ${fmt(exp)}R: o coach interfere menos.`,
    };
  return {
    level: 'médio',
    reason: `Aderência de ${pctTxt(adh)} nos últimos ${last.length} trades.`,
  };
}

// ─────────────────────────────────────── onboarding ───────────────────────────────────────

export type TraderLevel = 'iniciante' | 'intermediário' | 'avançado';

export interface QuizQuestion {
  id: string;
  q: string;
  options: string[];
  answer: number;
  explain: string;
}

export const LEVEL_QUIZ: QuizQuestion[] = [
  {
    id: 'lv_r',
    q: 'Você arrisca R$ 100 num trade e ganha R$ 250. Quanto foi o resultado em R?',
    options: ['+0,4R', '+2,5R', '+250R', 'Não dá para saber'],
    answer: 1,
    explain: '1R é o valor arriscado (R$ 100); R$ 250 ÷ R$ 100 = +2,5R.',
  },
  {
    id: 'lv_stop',
    q: 'O que acontece com uma ordem stop quando o preço de ativação é tocado?',
    options: [
      'É cancelada',
      'Vira uma ordem a mercado',
      'Vira uma ordem limitada no mesmo preço',
      'Espera o fechamento',
    ],
    answer: 1,
    explain: 'O stop vira ordem a mercado: garante a saída, mas pode escorregar em gaps.',
  },
  {
    id: 'lv_breakeven',
    q: 'Com alvo de 2R e stop de 1R, qual a taxa de acerto para empatar antes dos custos?',
    options: ['50%', '33%', '25%', '66%'],
    answer: 1,
    explain: 'Taxa de equilíbrio = 1 ÷ (1 + 2) ≈ 33%.',
  },
  {
    id: 'lv_size',
    q: 'Conta de R$ 20.000, risco de 1% e stop de R$ 60 por contrato. Quantos contratos?',
    options: ['1', '3', '20', '33'],
    answer: 1,
    explain: '1% = R$ 200; R$ 200 ÷ R$ 60 = 3,3 → 3 contratos (risco efetivo de R$ 180).',
  },
  {
    id: 'lv_sample',
    q: 'Depois de 20 trades com +0,5R de média, o que se pode concluir?',
    options: [
      'Que há vantagem',
      'Que não há vantagem',
      'Ainda nada: a amostra é pequena demais',
      'Que dá para dobrar o risco',
    ],
    answer: 2,
    explain:
      'Com 20 trades é ruído. São precisas centenas para distinguir vantagem de sorte (t ≈ 2).',
  },
  {
    id: 'lv_revenge',
    q: 'Você acabou de tomar um stop. Qual é a atitude do plano?',
    options: [
      'Entrar de novo para recuperar',
      'Dobrar o tamanho no próximo',
      'Pausar e refazer o checklist antes de nova entrada',
      'Tirar o stop no próximo trade',
    ],
    answer: 2,
    explain: 'Operar por vingança é um dos vieses mais caros; o antídoto é pausa e limite diário.',
  },
];

export function levelFromScore(correct: number): TraderLevel {
  return correct >= 5 ? 'avançado' : correct >= 3 ? 'intermediário' : 'iniciante';
}

/** Plano inicial sugerido pelo nível (o usuário revisa e confirma antes de salvar). */
export function proposePlan(level: TraderLevel, base: TradingPlan = DEFAULT_PLAN): TradingPlan {
  const setups: Record<TraderLevel, SetupId[]> = {
    iniciante: ['orb', 'pullback'],
    intermediário: ['orb', 'pullback', 'vwap'],
    avançado: [...base.setups],
  };
  return {
    ...base,
    name: `Plano inicial (${level})`,
    setups: setups[level],
    riskPerTradePct: level === 'iniciante' ? 0.005 : level === 'intermediário' ? 0.0075 : 0.01,
    minRR: level === 'iniciante' ? 2 : 1.5,
    maxDailyLossR: level === 'iniciante' ? 2 : 3,
    maxTradesPerDay: level === 'iniciante' ? 5 : level === 'intermediário' ? 8 : 10,
    pauseAfterConsecutiveLosses: level === 'avançado' ? 3 : 2,
    disciplineMode: true,
  };
}

// ─────────────────────────────── flashcards (repetição espaçada) ───────────────────────────────

export interface CardSchedule {
  ease: number;
  /** Intervalo em dias. */
  interval: number;
  reps: number;
  /** Próxima revisão (epoch ms). */
  due: number;
}

const DAY_MS = 86_400_000;

export function newSchedule(now: number): CardSchedule {
  return { ease: 2.5, interval: 0, reps: 0, due: now };
}

/** SM-2: nota de 0 a 5 (≥ 3 = lembrou). Erro volta para amanhã; acerto espaça. */
export function reviewCard(s: CardSchedule, grade: number, now: number): CardSchedule {
  const g = Math.max(0, Math.min(5, Math.round(grade)));
  const ease = Math.max(1.3, s.ease + (0.1 - (5 - g) * (0.08 + (5 - g) * 0.02)));
  if (g < 3) return { ease, interval: 1, reps: 0, due: now + DAY_MS };
  const reps = s.reps + 1;
  const interval = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(s.interval * ease);
  return { ease: Math.round(ease * 100) / 100, interval, reps, due: now + interval * DAY_MS };
}

export interface CardDraft {
  /** Chave estável (um cartão por tipo de erro ou por pergunta errada). */
  key: string;
  front: string;
  back: string;
  source: 'erro' | 'quiz';
}

const ANTIDOTE: Partial<Record<DetectorId, string>> = {
  no_stop: 'Aversão à perda: stop definido antes de entrar; use bracket/OCO.',
  stop_moved_away:
    'Aversão à perda: o stop decide quanto se perde se a ideia estiver errada. Só se move a favor.',
  stop_removed: 'Aversão à perda: sem stop, a perda não tem limite conhecido.',
  revenge: 'Operar por vingança: pausa obrigatória e limite diário.',
  chase: 'FOMO: só entrar no gatilho do setup.',
  early_exit: 'Efeito disposição: alvo e stop móvel definidos antes.',
  held_loser: 'Efeito disposição: segurar perdas à espera de que o preço volte.',
  averaging_down:
    'Aversão à perda: aumentar posição perdedora transforma um erro pequeno num grande.',
  overtrading: 'Excesso de confiança: tamanho e número de trades fixos, definidos por regra.',
};

/** Cartões gerados a partir dos erros do próprio usuário (um por tipo, com o exemplo mais recente). */
export function cardsFromErrors(
  facts: readonly TradeFacts[],
  plan: TradingPlan,
  focus: Record<DetectorId, string>,
): CardDraft[] {
  const findings = detectErrors(facts, plan);
  const latest = new Map<DetectorId, (typeof findings)[number]>();
  for (const f of findings) latest.set(f.detector, f);
  return [...latest.values()].map((f) => ({
    key: `erro:${f.detector}`,
    front: `Situação real (${f.tradeIds.join(', ')}): ${f.detail} Qual é a regra para isso?`,
    back: `${focus[f.detector]}${ANTIDOTE[f.detector] ? ` (${ANTIDOTE[f.detector]})` : ''}`,
    source: 'erro' as const,
  }));
}

export function cardFromQuiz(q: QuizQuestion): CardDraft {
  return {
    key: `quiz:${q.id}`,
    front: q.q,
    back: `${q.options[q.answer]}. ${q.explain}`,
    source: 'quiz',
  };
}
