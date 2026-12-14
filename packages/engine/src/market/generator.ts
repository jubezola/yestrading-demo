import type { InstrumentSpec, Scenario, VenueSpec } from '@yestrading/shared';
import { createRng, type Rng } from '../rng';
import { generateCalendar, type CalendarEvent } from './calendar';
import { sessionMinutes } from './session-time';

/** Regimes ocultos do dia (não são enviados ao cliente). */
export const REGIMES = ['range', 'trend_up', 'trend_down', 'high_vol'] as const;
export type Regime = (typeof REGIMES)[number];

/** Cenários prontos (definidos em shared): "auto" é o pregão normal com regimes sorteados. */
export { SCENARIOS, SCENARIO_LABELS, type Scenario } from '@yestrading/shared';

/**
 * Um pregão sintético completo, pré-gerado e determinístico pela seed.
 * Resolução de 1 segundo por passo. O futuro nunca sai do servidor.
 */
export interface MarketDay {
  seed: string;
  symbol: string;
  tickSize: number;
  totalSteps: number;
  /** Último negócio em cada segundo, em ticks. */
  last: Int32Array;
  /** Volume negociado em cada segundo. */
  volume: Int32Array;
  /** Spread em ticks em cada segundo (≥ 1). */
  spread: Uint16Array;
  /** Lado agressor do último negócio: +1 comprador (negócio no ask), −1 vendedor (no bid). */
  side: Int8Array;
  /** Multiplicador de profundidade do livro em cada segundo. */
  liquidity: Float32Array;
  /** Regime oculto por minuto (índice em REGIMES). */
  regime: Uint8Array;
  depthPerLevel: number;
  prevClose: number;
  prevHigh: number;
  prevLow: number;
  calendar: CalendarEvent[];
  /** Palavras derivadas da seed, usadas para gerar o livro por hash. */
  bookSalt: number;
  scenario: Scenario;
}

/** Distribuição t de Student com ν = 4, normalizada para variância 1 (caudas gordas). */
function studentT4(rng: Rng): number {
  const z = rng.normal();
  let chi2 = 0;
  for (let i = 0; i < 4; i++) {
    const n = rng.normal();
    chi2 += n * n;
  }
  return (z / Math.sqrt(chi2 / 4)) * Math.SQRT1_2;
}

/** Arredondamento estocástico: preserva a média de movimentos menores que 1 tick. */
function stochasticRound(x: number, rng: Rng): number {
  const f = Math.floor(x);
  return f + (rng.next() < x - f ? 1 : 0);
}

const GARCH_ALPHA = 0.1;
const GARCH_BETA = 0.85;
const REGIME_SWITCH_PER_MIN = 1 / 40;
const TREND_DRIFT = 0.06; // fração do σ do minuto: efeito pequeno de propósito
const RANGE_REVERSION = 0.03; // por minuto, em direção à âncora
const NEWS_VOL_DECAY_S = 180;
const NEWS_SPREAD_DECAY_S = 120;

export function generateDay(
  seed: string,
  spec: InstrumentSpec,
  venue: VenueSpec,
  scenario: Scenario = 'auto',
): MarketDay {
  const rng = createRng(`${seed}|${spec.symbol}`);
  // o cenário usa um RNG próprio: o pregão "auto" continua idêntico para a mesma seed
  const srng = createRng(`${seed}|${spec.symbol}|${scenario}`);
  const sc = scenario;
  const minutes = sessionMinutes(venue);
  const T = minutes * 60;
  const lowLiq = sc === 'low_liquidity';
  const { dailyVol } = spec.sim;
  const baseSpreadTicks = spec.sim.baseSpreadTicks * (lowLiq ? 2 : 1);
  const depthPerLevel = Math.max(1, Math.round(spec.sim.depthPerLevel * (lowLiq ? 0.4 : 1)));
  const volumePerSec = spec.sim.volumePerSec * (lowLiq ? 0.35 : 1);
  const sigma0 = dailyVol / Math.sqrt(minutes); // σ de 1 minuto, em log-retorno
  const flatSeason = venue.id === 'CFD_CRYPTO';

  // Sazonalidade intradiária em U, normalizada para variância média 1 no dia.
  const seasonRaw = (m: number) =>
    flatSeason ? 1 : 0.55 + 1.3 * Math.exp(-m / 25) + 0.9 * Math.exp(-(minutes - m) / 25);
  let s2 = 0;
  for (let m = 0; m < minutes; m++) s2 += seasonRaw(m + 0.5) ** 2;
  const seasonNorm = Math.sqrt(s2 / minutes);
  const season = new Float64Array(minutes);
  for (let m = 0; m < minutes; m++) season[m] = seasonRaw(m + 0.5) / seasonNorm;

  const calendar = generateCalendar(seed, venue).map((e) =>
    sc === 'news_day' ? { ...e, impact: 'high' as const } : e,
  );
  const newsShock = sc === 'news_day' ? 2 : 1;
  const newsAt = new Map(calendar.map((e) => [e.step, e]));

  // Dia anterior e gap de abertura.
  const tick = spec.tickSize;
  const prevCloseTicks = Math.round(spec.referencePrice / tick);
  const prevHigh = Math.round(
    prevCloseTicks * Math.exp((0.3 + 0.4 * Math.abs(rng.normal())) * dailyVol),
  );
  const prevLow = Math.round(
    prevCloseTicks * Math.exp(-(0.3 + 0.4 * Math.abs(rng.normal())) * dailyVol),
  );
  let gap = studentT4(rng) * 0.35 * dailyVol;
  if (sc === 'gap') gap = (srng.next() < 0.5 ? -1 : 1) * (1.2 + 0.6 * srng.next()) * dailyVol;
  // flash crash: queda de ~2,5σ diário em 5 min entre 30% e 70% do pregão; recupera metade em 15 min
  const crashAt = sc === 'flash_crash' ? Math.floor(minutes * (0.3 + 0.4 * srng.next())) : -1;
  const trendReg = sc === 'trend_up' ? 1 : sc === 'trend_down' ? 2 : -1;
  let cur = Math.max(1, Math.round(prevCloseTicks * Math.exp(gap)));

  const last = new Int32Array(T);
  const volume = new Int32Array(T);
  const spread = new Uint16Array(T);
  const side = new Int8Array(T);
  const liquidity = new Float32Array(T);
  const regime = new Uint8Array(minutes);

  const forced = (r: number) =>
    trendReg >= 0 ? (srng.next() < 0.85 ? trendReg : 0) : sc === 'range' ? 0 : r;
  let reg = forced(pickRegime(rng));
  let h = 1; // variância condicional GARCH relativa à base
  let anchor = Math.log(cur * tick);
  let lastNews = -Infinity;
  let lastNewsImpact = 1;

  for (let m = 0; m < minutes; m++) {
    if (m > 0 && rng.next() < REGIME_SWITCH_PER_MIN) reg = forced(pickRegime(rng));
    regime[m] = reg;
    const regName = REGIMES[reg];
    const regVol = regName === 'high_vol' ? 1.7 : regName === 'range' ? 0.85 : 1;
    const seasonM = season[m] ?? 1;
    const sigmaM = sigma0 * seasonM * Math.sqrt(h) * regVol;
    const logp = Math.log(cur * tick);
    const trendK = trendReg >= 0 ? 2 : 1;
    const rangeK = sc === 'range' ? 2 : 1;
    const crashPhase =
      crashAt < 0
        ? 0
        : m >= crashAt && m < crashAt + 5
          ? 1
          : m >= crashAt + 5 && m < crashAt + 20
            ? 2
            : 0;
    const drift =
      (regName === 'trend_up'
        ? TREND_DRIFT * trendK * sigmaM
        : regName === 'trend_down'
          ? -TREND_DRIFT * trendK * sigmaM
          : regName === 'range'
            ? -RANGE_REVERSION * rangeK * (logp - anchor)
            : 0) +
      (crashPhase === 1 ? -(2.5 * dailyVol) / 5 : crashPhase === 2 ? (1.25 * dailyVol) / 15 : 0);
    const crashVol = crashPhase === 1 ? 2.5 : crashPhase === 2 ? 1.5 : 1;

    let noiseSum = 0;
    for (let k = 0; k < 60; k++) {
      const t = m * 60 + k;
      const ev = newsAt.get(t);
      if (ev) {
        lastNews = t;
        lastNewsImpact = ev.impact === 'high' ? 1 : 0.5;
      }
      const sinceNews = t - lastNews;
      const newsVol =
        sinceNews >= 0 ? 1 + 2.5 * lastNewsImpact * Math.exp(-sinceNews / NEWS_VOL_DECAY_S) : 1;
      let untilNext = Infinity;
      for (const e of calendar) if (e.step >= t) untilNext = Math.min(untilNext, e.step - t);
      const preNews = untilNext <= 30 ? 1.5 : 0;
      const newsWiden =
        preNews +
        (sinceNews >= 0 ? 2 * lastNewsImpact * Math.exp(-sinceNews / NEWS_SPREAD_DECAY_S) : 0);

      const sigmaS = (sigmaM * newsVol * crashVol) / Math.sqrt(60);
      const noise = sigmaS * studentT4(rng);
      noiseSum += noise / newsVol; // o choque de notícia não realimenta o GARCH inteiro
      let r = drift / 60 + noise;
      if (ev) r += studentT4(rng) * 3 * newsShock * sigma0 * (ev.impact === 'high' ? 1 : 0.5);

      const delta = cur * (Math.exp(r) - 1);
      const stepTicks = stochasticRound(delta, rng);
      cur = Math.max(1, cur + stepTicks);

      const volFactor = Math.sqrt(Math.sqrt(h) * regVol * newsVol * crashVol);
      const lambda = volumePerSec * (flatSeason ? 1 : seasonM) * volFactor;
      let vol = Math.round(lambda * Math.exp(0.6 * rng.normal() - 0.18));
      if (stepTicks !== 0 && vol < 1) vol = 1;

      const openWiden = 1.2 * Math.exp(-t / 300);
      const volWiden = 0.6 * Math.max(0, Math.sqrt(h) * regVol - 1) + (crashPhase === 1 ? 3 : 0);
      const jitter = 0.85 + 0.3 * rng.next();
      const sp = Math.max(
        1,
        Math.round(baseSpreadTicks * (1 + openWiden + newsWiden + volWiden) * jitter),
      );

      last[t] = cur;
      volume[t] = Math.max(0, vol);
      spread[t] = sp;
      side[t] = stepTicks > 0 ? 1 : stepTicks < 0 ? -1 : rng.next() < 0.5 ? 1 : -1;
      liquidity[t] =
        Math.pow(baseSpreadTicks / sp, 0.7) *
        (newsWiden > 0.5 ? 0.4 : 1) *
        (lowLiq ? 0.5 : 1) *
        (crashPhase === 1 ? 0.3 : 1);
    }

    // GARCH(1,1) no minuto: choque padronizado pela base sazonal.
    const e = noiseSum / (sigma0 * seasonM);
    h = Math.min(6, 1 - GARCH_ALPHA - GARCH_BETA + GARCH_ALPHA * e * e + GARCH_BETA * h);
    // âncora lenta (meia-vida ≈ 30 min) para a reversão em dia lateral
    anchor += (Math.log(cur * tick) - anchor) * (1 - Math.pow(0.5, 1 / 30));
  }

  return {
    seed,
    symbol: spec.symbol,
    tickSize: tick,
    totalSteps: T,
    last,
    volume,
    spread,
    side,
    liquidity,
    regime,
    depthPerLevel,
    prevClose: prevCloseTicks,
    prevHigh: Math.max(prevHigh, prevCloseTicks),
    prevLow: Math.min(prevLow, prevCloseTicks),
    calendar,
    bookSalt: createRng(`${seed}|${spec.symbol}|book`).int(0, 2 ** 31 - 1),
    scenario,
  };
}

function pickRegime(rng: Rng): number {
  const u = rng.next();
  return u < 0.4 ? 0 : u < 0.6 ? 1 : u < 0.8 ? 2 : 3;
}
