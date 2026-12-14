import type { InstrumentSpec } from '@yestrading/shared';

/**
 * O motor representa preços em ticks inteiros para evitar erro de ponto flutuante (ADR-0003).
 * Estas funções convertem entre preço e ticks.
 */
export function priceToTicks(price: number, tickSize: number): number {
  return Math.round(price / tickSize);
}

export function ticksToPrice(ticks: number, tickSize: number): number {
  // arredonda para as casas do tick para não produzir 0.30000000000000004
  const decimals = Math.max(0, Math.ceil(-Math.log10(tickSize)) + 1);
  return Number((ticks * tickSize).toFixed(decimals));
}

export function isOnTick(price: number, tickSize: number): boolean {
  const ticks = price / tickSize;
  return Math.abs(ticks - Math.round(ticks)) < 1e-9;
}

export interface PositionSizeInput {
  capital: number;
  /** Fração de risco, ex.: 0.01 para 1%. */
  riskFraction: number;
  entry: number;
  stop: number;
  spec: Pick<InstrumentSpec, 'pointValue'>;
}

export interface PositionSizeResult {
  /** Quantidade (contratos/ações), arredondada para baixo. */
  quantity: number;
  /** Risco monetário permitido = capital × risco%. */
  riskBudget: number;
  /** Risco monetário por unidade = |entrada − stop| × valor do ponto. */
  riskPerUnit: number;
  /** Risco efetivo com a quantidade arredondada. */
  actualRisk: number;
}

/** Tamanho da posição = (capital × risco%) ÷ risco por unidade, sempre para baixo. */
export function positionSize(input: PositionSizeInput): PositionSizeResult {
  const { capital, riskFraction, entry, stop, spec } = input;
  if (!(capital > 0)) throw new RangeError('capital deve ser > 0');
  if (!(riskFraction > 0 && riskFraction <= 1)) throw new RangeError('risco% deve estar em (0, 1]');
  const riskPerUnit = Math.abs(entry - stop) * spec.pointValue;
  if (!(riskPerUnit > 0)) throw new RangeError('o stop deve ser diferente da entrada');
  const riskBudget = capital * riskFraction;
  // tolerância relativa para 2.9999999999 não virar 2, sem nunca exceder o orçamento de forma material
  let quantity = Math.floor(riskBudget / riskPerUnit + 1e-9);
  if (quantity * riskPerUnit > riskBudget * (1 + 1e-9)) quantity -= 1;
  return { quantity, riskBudget, riskPerUnit, actualRisk: quantity * riskPerUnit };
}
