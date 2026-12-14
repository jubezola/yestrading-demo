/**
 * Tabela de instrumentos fictícios com especificações reais (configurável).
 * Valores monetários de custos estão em unidades mínimas (centavos) da moeda do instrumento.
 * Margens da B3 e de micro futuros são referências e devem ser confirmadas: as corretoras podem exigir mais.
 */
export type Currency = 'BRL' | 'EUR' | 'USD';
export type InstrumentKind = 'future' | 'stock' | 'cfd';
export type CfdClass = 'index' | 'fx_major' | 'stock' | 'crypto';

export type VenueId =
  | 'B3_STOCKS'
  | 'B3_WIN'
  | 'B3_WDO'
  | 'CME_EQUITY'
  | 'EURONEXT_LIS'
  | 'US_EQUITY'
  | 'CFD_EU'
  | 'CFD_CRYPTO';

/** Custos por instrumento, em unidades mínimas da moeda do instrumento. Percentuais como fração (0.0005 = 0,05%). */
export interface CostSpec {
  /** Corretagem fixa por ordem (cobrada no primeiro fill de cada ordem). */
  commissionPerOrder: number;
  /** Corretagem por contrato/ação. */
  commissionPerUnit: number;
  /** Corretagem como fração do nocional. */
  commissionPct: number;
  /** Corretagem mínima por ordem. */
  commissionMinPerOrder: number;
  /** Emolumentos/taxas de bolsa por contrato/ação. */
  exchangeFeePerUnit: number;
  /** Emolumentos/taxas de bolsa como fração do nocional. */
  exchangeFeePct: number;
  /** Taxa cobrada por posição zerada compulsoriamente pela corretora. */
  forcedFlattenFee: number;
  /** Financiamento overnight anual de CFD (fração). Só se aplica a posições levadas para o dia seguinte. */
  financingAnnualPct: number;
}

/** Parâmetros do simulador sintético (calibração em docs/simulator.md). */
export interface SimSpec {
  /** Volatilidade diária típica, em fração (0.013 = 1,3%). */
  dailyVol: number;
  /** Spread típico, em ticks. */
  baseSpreadTicks: number;
  /** Quantidade típica por nível do livro. */
  depthPerLevel: number;
  /** Volume médio negociado por segundo. */
  volumePerSec: number;
}

export interface InstrumentSpec {
  symbol: string;
  name: string;
  mirrors: string;
  kind: InstrumentKind;
  currency: Currency;
  /** Menor variação de preço, em pontos. */
  tickSize: number;
  /** Valor monetário de 1 ponto por contrato/unidade. */
  pointValue: number;
  /** Casas decimais para exibir o preço. */
  priceDecimals: number;
  /** Rótulo da unidade de quantidade. */
  unitLabel: string;
  /** Pregão que define horário e fuso. */
  venue: VenueId;
  /** Margem de day trade por contrato, em unidades mínimas (futuros). */
  dayTradeMarginPerContract?: number;
  /** Alavancagem máxima (CFD, regra ESMA para varejo). */
  maxLeverage?: number;
  cfdClass?: CfdClass;
  /** Preço de fechamento do "dia anterior" usado como base do simulador. */
  referencePrice: number;
  /** Quantidade máxima padrão por ordem (circuit breaker de tamanho). */
  defaultMaxQty: number;
  costs: CostSpec;
  sim: SimSpec;
}

const NO_COSTS: CostSpec = {
  commissionPerOrder: 0,
  commissionPerUnit: 0,
  commissionPct: 0,
  commissionMinPerOrder: 0,
  exchangeFeePerUnit: 0,
  exchangeFeePct: 0,
  forcedFlattenFee: 0,
  financingAnnualPct: 0,
};

export const INSTRUMENTS: readonly InstrumentSpec[] = [
  {
    symbol: 'WINSIM',
    name: 'Mini-índice simulado',
    mirrors: 'WIN (B3)',
    kind: 'future',
    currency: 'BRL',
    tickSize: 5,
    pointValue: 0.2,
    priceDecimals: 0,
    unitLabel: 'contratos',
    venue: 'B3_WIN',
    dayTradeMarginPerContract: 155_00,
    referencePrice: 130_000,
    defaultMaxQty: 20,
    // corretagem zero é comum; emolumentos + registro de day trade ≈ R$0,25 por contrato por lado (aproximado)
    costs: { ...NO_COSTS, exchangeFeePerUnit: 25 },
    sim: { dailyVol: 0.013, baseSpreadTicks: 1, depthPerLevel: 120, volumePerSec: 40 },
  },
  {
    symbol: 'WDOSIM',
    name: 'Mini-dólar simulado',
    mirrors: 'WDO (B3)',
    kind: 'future',
    currency: 'BRL',
    tickSize: 0.5,
    pointValue: 10,
    priceDecimals: 1,
    unitLabel: 'contratos',
    venue: 'B3_WDO',
    dayTradeMarginPerContract: 140_00,
    referencePrice: 5_500,
    defaultMaxQty: 20,
    costs: { ...NO_COSTS, exchangeFeePerUnit: 110 },
    sim: { dailyVol: 0.009, baseSpreadTicks: 1, depthPerLevel: 60, volumePerSec: 15 },
  },
  {
    symbol: 'MESSIM',
    name: 'Micro S&P simulado',
    mirrors: 'Micro E-mini S&P 500 (MES)',
    kind: 'future',
    currency: 'USD',
    tickSize: 0.25,
    pointValue: 5,
    priceDecimals: 2,
    unitLabel: 'contratos',
    venue: 'CME_EQUITY',
    dayTradeMarginPerContract: 50_00,
    referencePrice: 6_000,
    defaultMaxQty: 20,
    costs: { ...NO_COSTS, commissionPerUnit: 50, exchangeFeePerUnit: 35 },
    sim: { dailyVol: 0.01, baseSpreadTicks: 1, depthPerLevel: 40, volumePerSec: 10 },
  },
  {
    symbol: 'MNQSIM',
    name: 'Micro Nasdaq simulado',
    mirrors: 'Micro E-mini Nasdaq-100 (MNQ)',
    kind: 'future',
    currency: 'USD',
    tickSize: 0.25,
    pointValue: 2,
    priceDecimals: 2,
    unitLabel: 'contratos',
    venue: 'CME_EQUITY',
    dayTradeMarginPerContract: 100_00,
    referencePrice: 21_000,
    defaultMaxQty: 20,
    costs: { ...NO_COSTS, commissionPerUnit: 50, exchangeFeePerUnit: 35 },
    sim: { dailyVol: 0.014, baseSpreadTicks: 1, depthPerLevel: 20, volumePerSec: 8 },
  },
  {
    symbol: 'BRSIM3',
    name: 'Ação BR simulada',
    mirrors: 'ação B3 genérica',
    kind: 'stock',
    currency: 'BRL',
    tickSize: 0.01,
    pointValue: 1,
    priceDecimals: 2,
    unitLabel: 'ações',
    venue: 'B3_STOCKS',
    referencePrice: 35,
    defaultMaxQty: 10_000,
    costs: { ...NO_COSTS, exchangeFeePct: 0.00023 },
    sim: { dailyVol: 0.02, baseSpreadTicks: 1, depthPerLevel: 3_000, volumePerSec: 600 },
  },
  {
    symbol: 'LISSIM',
    name: 'Ação EU simulada',
    mirrors: 'ação Euronext Lisboa genérica',
    kind: 'stock',
    currency: 'EUR',
    tickSize: 0.01,
    pointValue: 1,
    priceDecimals: 2,
    unitLabel: 'ações',
    venue: 'EURONEXT_LIS',
    referencePrice: 50,
    defaultMaxQty: 5_000,
    costs: { ...NO_COSTS, commissionPerOrder: 2_00, exchangeFeePct: 0.00005 },
    sim: { dailyVol: 0.016, baseSpreadTicks: 2, depthPerLevel: 800, volumePerSec: 80 },
  },
  {
    symbol: 'USSIM',
    name: 'Ação US simulada',
    mirrors: 'ação americana genérica',
    kind: 'stock',
    currency: 'USD',
    tickSize: 0.01,
    pointValue: 1,
    priceDecimals: 2,
    unitLabel: 'ações',
    venue: 'US_EQUITY',
    referencePrice: 180,
    defaultMaxQty: 5_000,
    costs: { ...NO_COSTS, commissionPerUnit: 0.5, commissionMinPerOrder: 1_00 },
    sim: { dailyVol: 0.018, baseSpreadTicks: 1, depthPerLevel: 1_500, volumePerSec: 300 },
  },
  {
    symbol: 'IDXCFD',
    name: 'CFD de índice simulado',
    mirrors: 'CFD de índice principal',
    kind: 'cfd',
    currency: 'EUR',
    tickSize: 0.1,
    pointValue: 1,
    priceDecimals: 1,
    unitLabel: 'CFDs',
    venue: 'CFD_EU',
    cfdClass: 'index',
    maxLeverage: 20,
    referencePrice: 18_000,
    defaultMaxQty: 50,
    costs: { ...NO_COSTS, financingAnnualPct: 0.06 },
    sim: { dailyVol: 0.011, baseSpreadTicks: 10, depthPerLevel: 100, volumePerSec: 20 },
  },
  {
    symbol: 'FXCFD',
    name: 'CFD FX major simulado',
    mirrors: 'CFD de par FX major (1 lote = 100.000)',
    kind: 'cfd',
    currency: 'USD',
    tickSize: 0.00001,
    pointValue: 100_000,
    priceDecimals: 5,
    unitLabel: 'lotes',
    venue: 'CFD_EU',
    cfdClass: 'fx_major',
    maxLeverage: 30,
    referencePrice: 1.1,
    defaultMaxQty: 10,
    costs: { ...NO_COSTS, financingAnnualPct: 0.05 },
    sim: { dailyVol: 0.005, baseSpreadTicks: 8, depthPerLevel: 50, volumePerSec: 10 },
  },
  {
    symbol: 'STKCFD',
    name: 'CFD de ação simulado',
    mirrors: 'CFD de ação',
    kind: 'cfd',
    currency: 'EUR',
    tickSize: 0.01,
    pointValue: 1,
    priceDecimals: 2,
    unitLabel: 'CFDs',
    venue: 'CFD_EU',
    cfdClass: 'stock',
    maxLeverage: 5,
    referencePrice: 75,
    defaultMaxQty: 5_000,
    costs: { ...NO_COSTS, financingAnnualPct: 0.06 },
    sim: { dailyVol: 0.018, baseSpreadTicks: 5, depthPerLevel: 1_000, volumePerSec: 50 },
  },
  {
    symbol: 'BTCCFD',
    name: 'CFD cripto simulado',
    mirrors: 'CFD de cripto (1 CFD = 0,01 unidade)',
    kind: 'cfd',
    currency: 'USD',
    tickSize: 1,
    pointValue: 0.01,
    priceDecimals: 0,
    unitLabel: 'CFDs',
    venue: 'CFD_CRYPTO',
    cfdClass: 'crypto',
    maxLeverage: 2,
    referencePrice: 90_000,
    defaultMaxQty: 100,
    costs: { ...NO_COSTS, financingAnnualPct: 0.1 },
    sim: { dailyVol: 0.03, baseSpreadTicks: 30, depthPerLevel: 200, volumePerSec: 20 },
  },
];

export function getInstrument(symbol: string): InstrumentSpec {
  const spec = INSTRUMENTS.find((i) => i.symbol === symbol);
  if (!spec) throw new Error(`Instrumento desconhecido: ${symbol}`);
  return spec;
}

/** Valor monetário de 1 tick por contrato/unidade, na moeda do instrumento. */
export function tickValue(spec: InstrumentSpec): number {
  return spec.tickSize * spec.pointValue;
}

/** Valor de 1 tick em unidades mínimas (centavos). Inteiro para todos os instrumentos da tabela. */
export function tickValueMinor(spec: InstrumentSpec): number {
  return Math.round(spec.tickSize * spec.pointValue * 100);
}

/** Converte preço para ticks inteiros, ou null se o preço não estiver no tick. */
export function priceToTicksStrict(price: number, tickSize: number): number | null {
  if (!Number.isFinite(price)) return null;
  const t = price / tickSize;
  const r = Math.round(t);
  return Math.abs(t - r) < 1e-6 ? r : null;
}

/** Converte ticks em preço, sem resíduo de ponto flutuante. */
export function ticksToPriceFor(
  ticks: number,
  spec: Pick<InstrumentSpec, 'tickSize' | 'priceDecimals'>,
): number {
  return Number((ticks * spec.tickSize).toFixed(spec.priceDecimals));
}
