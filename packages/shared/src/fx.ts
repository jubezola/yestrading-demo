import type { Currency } from './instruments';

/**
 * Câmbio fictício e fixo do simulador (configurável). Valor de 1 unidade de cada moeda em BRL.
 * Cruzamentos derivam desta tabela, então são sempre consistentes.
 */
export interface FxConfig {
  valueInBrl: Record<Currency, number>;
  /** Spread cobrado na conversão, como fração (0.005 = 0,5%). */
  spread: number;
}

export const DEFAULT_FX: FxConfig = {
  valueInBrl: { BRL: 1, USD: 5.5, EUR: 6.0 },
  spread: 0.005,
};

export function midRate(from: Currency, to: Currency, fx: FxConfig = DEFAULT_FX): number {
  return fx.valueInBrl[from] / fx.valueInBrl[to];
}

export interface Conversion {
  /** Valor convertido, em unidades mínimas da moeda de destino. */
  amount: number;
  /** Custo do spread, em unidades mínimas da moeda de destino (sempre ≥ 0). */
  spreadCost: number;
  rate: number;
}

/**
 * Converte um valor (unidades mínimas) aplicando o spread contra o cliente:
 * recebimentos convertem por menos, pagamentos custam mais.
 */
export function convertMinor(
  amountMinor: number,
  from: Currency,
  to: Currency,
  fx: FxConfig = DEFAULT_FX,
): Conversion {
  if (from === to) return { amount: amountMinor, spreadCost: 0, rate: 1 };
  const mid = midRate(from, to, fx);
  const atMid = amountMinor * mid;
  const rate = amountMinor >= 0 ? mid * (1 - fx.spread) : mid * (1 + fx.spread);
  const amount = Math.round(amountMinor * rate);
  return { amount, spreadCost: Math.round(Math.abs(atMid - amount)), rate };
}

const MINOR_DIGITS: Record<Currency, number> = { BRL: 2, EUR: 2, USD: 2 };

export function minorToMajor(minor: number, currency: Currency): number {
  return minor / 10 ** MINOR_DIGITS[currency];
}

export function majorToMinor(major: number, currency: Currency): number {
  return Math.round(major * 10 ** MINOR_DIGITS[currency]);
}
