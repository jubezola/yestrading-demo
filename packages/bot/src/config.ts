import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Teto rígido de risco por operação: nenhuma configuração passa daqui. */
export const MAX_RISK_PCT = 0.02;

const pct = z.number().min(0).max(1);
const int = (min: number, max: number) => z.number().int().min(min).max(max);

const strategySchema = z
  .object({
    atrPeriod: int(2, 100).default(14),
    /** Velas de cada lado para confirmar um pivô. */
    pivotWing: int(1, 10).default(2),
    structureMinDiffAtr: z.number().min(0).default(0.1),
    zoneLookback: int(20, 1000).default(200),
    zoneToleranceAtr: z.number().positive().default(0.5),
    zoneMaxWidthAtr: z.number().positive().default(0.75),
    zoneMinTouches: int(2, 10).default(2),
    zoneBreakAtr: z.number().min(0).default(0.1),
    strongBodyPct: pct.default(0.7),
    strongRangeAtr: z.number().positive().default(1.2),
    hammerWickBody: z.number().positive().default(2),
    hammerOppositeWickPct: pct.default(0.15),
    hammerMinBodyPct: pct.default(0.05),
    pullbackMin: int(1, 50).default(2),
    pullbackMax: int(2, 100).default(10),
    pullbackBodyRatio: z.number().positive().default(0.5),
    stopBufferAtr: z.number().min(0).default(0.1),
    /** Ganho líquido mínimo ÷ perda líquida. */
    minNetRR: z.number().positive().default(2),
    /** Custo total máximo em fração da distância até o stop. */
    maxCostRiskPct: z.number().positive().default(0.15),
  })
  .prefault({});

const riskSchema = z
  .object({
    riskPct: z.number().positive().max(MAX_RISK_PCT, 'Risco acima de 2% é recusado.').default(0.01),
    maxLeverage: z.number().positive().max(10).default(3),
    maxConsecutiveStops: int(1, 10).default(2),
    maxDailyLossPct: z.number().positive().max(0.1).default(0.03),
    maxDrawdownPct: z.number().positive().max(0.5).default(0.1),
  })
  .prefault({});

const marketSchema = z
  .object({
    symbol: z
      .string()
      .regex(/^[A-Z0-9]{5,20}$/)
      .default('BTCUSDT'),
    interval: z.enum(['5m', '15m', '1h', '4h']).default('15m'),
    /** Valor monetário de 1 ponto por unidade. */
    pointValue: z.number().positive().default(1),
    qtyStep: z.number().positive().default(0.00001),
    minQty: z.number().positive().default(0.00001),
    minNotional: z.number().min(0).default(5),
    /** Comissão por lado, fração do valor negociado. */
    feePct: pct.default(0.001),
    /** Spread total, fração do preço (metade em cada lado). */
    spreadPct: pct.default(0.0001),
    /** Deslizamento por lado, fração do preço. */
    slippagePct: pct.default(0.0002),
  })
  .prefault({});

export const configSchema = z.strictObject({
  capital: z.number().positive().default(1000),
  /** Fuso que define o "dia" dos limites de risco. */
  timeZone: z.string().default('Europe/Lisbon'),
  /** Depois de um buraco nos dados, quantas velas sem decidir. */
  cooldownAfterGap: int(0, 500).default(20),
  strategy: strategySchema,
  risk: riskSchema,
  market: marketSchema,
});

export type BotConfig = z.infer<typeof configSchema>;
export type StrategyParams = BotConfig['strategy'];

export const DEFAULT_CONFIG: BotConfig = configSchema.parse({});

export const INTERVAL_MS: Record<BotConfig['market']['interval'], number> = {
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
};

export function loadConfig(path: string): BotConfig {
  return configSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
