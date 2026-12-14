import type { BotConfig } from './config';
import { mirror, type Candle } from './analysis/candles';
import { Analyzer, type Step } from './analysis/pullback';
import { obstacle } from './analysis/zones';
import type { Limits } from './risk/limits';
import { planTrade, positionSize, type Direction } from './risk/sizing';

export type Status = 'cumprido' | 'falha' | 'não verificável';
export interface Check {
  criterion: string;
  status: Status;
  evidence: string;
}

const n = (x: number) => x.toLocaleString('pt-PT', { maximumFractionDigits: 2 });

/** Só leitura: diz o que está e não está cumprido na última vela fechada. Não dá ordens. */
export function analyze(
  candles: readonly Candle[],
  config: BotConfig,
  limits: Limits | null = null,
) {
  const p = config.strategy;
  return (['compra', 'venda'] as const).map((direction: Direction) => {
    const d = direction === 'compra' ? 1 : -1;
    const analyzer = new Analyzer(p);
    let step: Step | null = null;
    for (const c of candles) step = analyzer.step(d > 0 ? c : mirror(c));
    if (!step || step.atr === null) throw new Error('Poucas velas para analisar.');

    const signal = step.signal;
    const setup = analyzer.setup;
    const zone = signal?.zone ?? setup?.zone ?? null;
    const trend =
      d > 0
        ? step.trend
        : step.trend === 'ALTA'
          ? 'BAIXA'
          : step.trend === 'BAIXA'
            ? 'ALTA'
            : 'LATERAL';
    const price = (x: number) => n(x * d);
    const span = (z: { lo: number; hi: number }) =>
      d > 0 ? `${n(z.lo)} a ${n(z.hi)}` : `${n(-z.hi)} a ${n(-z.lo)}`;
    const zones = analyzer.zones();
    // a zona a romper: a mais próxima à frente do preço, no sentido analisado
    const lastClose = analyzer.candles.at(-1)!.c;
    const ahead = zones.filter((z) => z.hi >= lastClose).sort((a, b) => a.lo - b.lo)[0];
    const kind = d > 0 ? 'resistência' : 'suporte';
    const nearest = d > 0 ? 'resistência mais próxima' : 'suporte mais próximo';

    const checks: Check[] = [
      {
        criterion: 'Estrutura',
        status: step.trend === 'ALTA' ? 'cumprido' : 'falha',
        evidence: `${trend} pelos 2 últimos topos e fundos confirmados`,
      },
      {
        criterion: 'Zona',
        status: zone || ahead ? 'cumprido' : 'falha',
        evidence: zone
          ? `zona do setup: ${span(zone)}`
          : ahead
            ? `${nearest} (${ahead.touches} toques): ${span(ahead)}`
            : `sem ${kind} com 2 toques à frente do preço`,
      },
      {
        criterion: 'Rompimento',
        status: setup || signal ? 'cumprido' : 'falha',
        evidence: setup || signal ? 'vela de força fechou além da zona' : 'sem rompimento ativo',
      },
      {
        criterion: 'Pullback',
        status: setup?.state === 'PULLBACK' || signal ? 'cumprido' : 'falha',
        evidence: signal || setup?.state === 'PULLBACK' ? 'preço regressou à zona' : 'ainda não',
      },
      {
        criterion: 'Gatilho',
        status: signal ? 'cumprido' : 'falha',
        evidence: signal
          ? `${signal.pattern} na última vela fechada`
          : 'sem gatilho na última vela',
      },
    ];

    let levels: {
      entry: number;
      stop: number;
      target: number;
      qty: number | null;
      /** A conta do tamanho, por extenso. */
      sizing: string;
    } | null = null;
    if (signal) {
      // a entrada real é a abertura seguinte: o último fecho serve de referência
      const plan = planTrade(
        direction,
        d * signal.close,
        d * signal.stop,
        p.minNetRR,
        config.market,
      );
      const blockedBy = plan
        ? obstacle(zones, d * plan.entryRef, d * plan.target, signal.zone)
        : null;
      const ok = !!plan && plan.costRiskPct <= p.maxCostRiskPct && !blockedBy;
      checks.push({
        criterion: '1:2 líquido',
        status: ok ? 'cumprido' : 'falha',
        evidence: !plan
          ? 'preço já além do stop'
          : blockedBy
            ? `zona contrária antes do alvo: ${span(blockedBy)}`
            : `custo = ${n(plan.costRiskPct * 100)}% do risco (máximo ${p.maxCostRiskPct * 100}%); alvo ${n(plan.target)}`,
      });
      if (plan) {
        const capital = limits?.state.equity ?? config.capital;
        const size = positionSize({
          capital,
          riskPct: config.risk.riskPct,
          lossPerUnit: plan.lossPerUnit,
          entry: plan.entry,
          maxLeverage: config.risk.maxLeverage,
          market: config.market,
        });
        levels = {
          entry: plan.entry,
          stop: plan.stop,
          target: plan.target,
          qty: size.ok ? size.qty : null,
          sizing: `${n(capital)} × ${config.risk.riskPct * 100}% = ${n(capital * config.risk.riskPct)} de risco; perda por unidade no stop = ${n(plan.lossPerUnit)}; ${
            size.ok ? `tamanho = ${size.qty}` : size.reason
          }`,
        };
      }
    } else
      checks.push({
        criterion: '1:2 líquido',
        status: 'não verificável',
        evidence: setup
          ? `sem gatilho não há stop; a zona está em ${price(setup.zone.hi)}`
          : 'sem setup',
      });

    const blocked = limits?.blocked() ?? null;
    checks.push({
      criterion: 'Limites diários',
      status: !limits ? 'não verificável' : blocked ? 'falha' : 'cumprido',
      evidence: !limits ? 'sem simulação em curso' : (blocked ?? 'sem paragens ativas'),
    });
    return { direction, checks, levels };
  });
}
