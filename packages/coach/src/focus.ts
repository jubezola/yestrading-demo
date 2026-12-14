import { sessionMinutes } from '@yestrading/engine';
import {
  INSTRUMENTS,
  VENUES,
  midRate,
  tickValueMinor,
  zonedDate,
  zonedParts,
  zonedTimeToEpoch,
  type Currency,
  type InstrumentSpec,
  type VenueId,
} from '@yestrading/shared';

/** Onde o aluno mora e opera de verdade: decide moeda, horário e quais bolsas estão ao alcance. */
export type HomeRegion = 'BR' | 'PT';

export const REGIONS: Record<HomeRegion, { label: string; currency: Currency; timeZone: string }> =
  {
    BR: { label: 'Brasil', currency: 'BRL', timeZone: 'America/Sao_Paulo' },
    PT: { label: 'Portugal', currency: 'EUR', timeZone: 'Europe/Lisbon' },
  };

export interface FocusInput {
  region: HomeRegion;
  accounts: ReadonlyArray<{ currency: Currency; balanceMinor: number }>;
  /** Risco por trade do plano (fração do patrimônio). */
  riskPerTradePct: number;
  planMarkets: readonly string[];
  /** Trades fechados no diário por instrumento (prática acumulada). */
  practice?: Readonly<Record<string, number>>;
  /** Agora (epoch ms), para converter o horário do pregão para o fuso do aluno. */
  nowMs: number;
}

export interface MarketFit {
  symbol: string;
  score: number;
  verdict: 'foco' | 'alternativa' | 'evitar';
  /** Motivo que tira o mercado da lista (nem 1 contrato cabe, custo alto demais, fora de alcance). */
  blocker: string | null;
  pros: string[];
  cons: string[];
  /** Stop típico (1,5 desvio de 5 min), em pontos e na moeda da conta usada. */
  stopPoints: number;
  stopMinor: number;
  accountCurrency: Currency;
  /** Quantos contratos/ações cabem no risco por trade com esse stop (limitado pelo capital). */
  units: number;
  /** Custo de ida e volta (corretagem, taxas e spread) como fração do stop típico. */
  costOfStop: number;
  /** Horário do pregão no fuso do aluno. */
  localHours: string;
}

/** Acesso real a partir do país: bolsas locais, exterior possível, fora de alcance. */
const ACCESS: Record<
  HomeRegion,
  Partial<Record<VenueId, { delta: number; text: string; blocker?: boolean }>>
> = {
  BR: {
    B3_WIN: {
      delta: 10,
      text: 'Bolsa do seu país: corretora local, horário de Brasília e imposto direto no DARF',
    },
    B3_WDO: {
      delta: 10,
      text: 'Bolsa do seu país: corretora local, horário de Brasília e imposto direto no DARF',
    },
    B3_STOCKS: { delta: 10, text: 'Bolsa do seu país: corretora local e imposto direto no DARF' },
    CME_EQUITY: {
      delta: -10,
      text: 'Opera pelo exterior: remessa, câmbio e imposto mais trabalhosos',
    },
    US_EQUITY: {
      delta: -10,
      text: 'Opera pelo exterior: remessa, câmbio e imposto mais trabalhosos',
    },
    EURONEXT_LIS: {
      delta: -15,
      text: 'Bolsa europeia: corretora no exterior e pregão de madrugada/manhã',
    },
    CFD_EU: { delta: -20, text: 'CFD não é oferecido por corretoras reguladas no Brasil' },
    CFD_CRYPTO: { delta: -20, text: 'CFD não é oferecido por corretoras reguladas no Brasil' },
  },
  PT: {
    B3_WIN: {
      delta: -40,
      text: 'B3 exige corretora brasileira (com CPF): fora de alcance a partir de Portugal',
      blocker: true,
    },
    B3_WDO: {
      delta: -40,
      text: 'B3 exige corretora brasileira (com CPF): fora de alcance a partir de Portugal',
      blocker: true,
    },
    B3_STOCKS: {
      delta: -40,
      text: 'B3 exige corretora brasileira (com CPF): fora de alcance a partir de Portugal',
      blocker: true,
    },
    CME_EQUITY: {
      delta: 0,
      text: 'Acessível por corretora internacional regulada na UE; resultado em USD',
    },
    US_EQUITY: { delta: 0, text: 'Acessível por corretora internacional; resultado em USD' },
    EURONEXT_LIS: { delta: 10, text: 'Bolsa do seu país: horário de Lisboa e resultado em euros' },
  },
};

const pctTxt = (x: number) => `${(x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const moneyTxt = (minor: number, c: Currency) =>
  (minor / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: c,
    maximumFractionDigits: 0,
  });

function localHours(spec: InstrumentSpec, timeZone: string, nowMs: number): string {
  const venue = VENUES[spec.venue];
  if (venue.id === 'CFD_CRYPTO') return '24 h, todos os dias';
  const date = zonedDate(nowMs, venue.timeZone);
  const at = (hhmm: string) =>
    zonedParts(zonedTimeToEpoch(date, hhmm, venue.timeZone), timeZone).hms.slice(0, 5);
  return `${at(venue.open)}–${at(venue.close)}`;
}

/** Avalia um instrumento para o aluno (sem decidir o veredito, que depende dos outros). */
function fitOf(spec: InstrumentSpec, input: FocusInput): Omit<MarketFit, 'verdict'> {
  const region = REGIONS[input.region];
  const venue = VENUES[spec.venue];
  const pros: string[] = [];
  const weighted: Array<{ text: string; w: number }> = [];
  let blocker: string | null = null;
  let score = 100;
  /** Ponto contra: tira `w` da pontuação e entra na lista pelo peso. */
  const con = (w: number, text: string) => {
    score -= w;
    weighted.push({ text, w });
  };

  // conta usada: a da moeda do instrumento; sem ela, a da moeda do país (com câmbio)
  const own = input.accounts.find((a) => a.currency === spec.currency);
  const acc =
    own ?? input.accounts.find((a) => a.currency === region.currency) ?? input.accounts[0];
  const accCurrency = acc?.currency ?? region.currency;
  const fx = midRate(spec.currency, accCurrency);
  const balance = acc?.balanceMinor ?? 0;

  // stop típico: 1,5 desvio de 5 min do instrumento (ao menos 4 ticks)
  const minutes = sessionMinutes(venue);
  const sd5 = spec.sim.dailyVol * Math.sqrt(5 / minutes);
  const stopTicks = Math.max(4, Math.round((1.5 * sd5 * spec.referencePrice) / spec.tickSize));
  const stopPoints = stopTicks * spec.tickSize;
  const stopInstr = stopTicks * tickValueMinor(spec); // por contrato/ação, moeda do instrumento
  const stopMinor = Math.round(stopInstr * fx);

  // quantos cabem no risco do plano e no capital (margem, alavancagem ou dinheiro à vista)
  const budget = balance * input.riskPerTradePct;
  const notionalInstr = spec.referencePrice * spec.pointValue * 100;
  const capitalPerUnit =
    spec.kind === 'future'
      ? (spec.dayTradeMarginPerContract ?? notionalInstr) * fx
      : spec.kind === 'cfd'
        ? (notionalInstr / (spec.maxLeverage ?? 1)) * fx
        : notionalInstr * fx;
  const byRisk = stopMinor > 0 ? Math.floor(budget / stopMinor) : 0;
  const byCapital = capitalPerUnit > 0 ? Math.floor(balance / capitalPerUnit) : 0;
  const units = Math.max(0, Math.min(byRisk, byCapital));

  // custo de ida e volta por unidade, com a corretagem por ordem dividida pelo lote
  const c = spec.costs;
  const lot = Math.max(1, units);
  const perOrder = Math.max(c.commissionPerOrder, c.commissionMinPerOrder) / lot;
  const perSide =
    c.commissionPerUnit +
    c.exchangeFeePerUnit +
    (c.commissionPct + c.exchangeFeePct) * notionalInstr;
  const spread = spec.sim.baseSpreadTicks * tickValueMinor(spec);
  const roundTrip = 2 * (perSide + perOrder) + spread;
  const costOfStop = stopInstr > 0 ? roundTrip / stopInstr : 1;

  const stopTxt = `${stopPoints.toLocaleString('pt-BR', { maximumFractionDigits: 5 })} pts (${moneyTxt(stopMinor, accCurrency)} por ${spec.kind === 'stock' ? 'ação' : 'contrato'})`;
  if (units < 1)
    blocker =
      byRisk < 1
        ? `Com ${moneyTxt(budget, accCurrency)} de risco por trade, nem 1 ${spec.kind === 'stock' ? 'lote' : 'contrato'} cabe no stop típico de ${stopTxt}.`
        : `O capital da conta (${moneyTxt(balance, accCurrency)}) não cobre a margem de 1 contrato.`;
  else if (units === 1) {
    const use = budget > 0 ? stopMinor / budget : 1;
    con(
      use > 0.8 ? 20 : 8,
      `Só 1 ${spec.kind === 'stock' ? 'unidade' : 'contrato'} cabe no seu risco (o stop típico usa ${pctTxt(use)} dele): sem folga para stop maior ou saída parcial.`,
    );
  } else
    pros.push(
      `Stop típico de ${stopTxt}: cabem ${units} ${spec.unitLabel} no seu risco por trade.`,
    );

  if (costOfStop > 0.2) {
    blocker ??= `Custos de ida e volta comem ${pctTxt(costOfStop)} do stop típico: a expectativa fica negativa antes de começar.`;
  } else if (costOfStop > 0.1) {
    con(20, `Custos altos: ${pctTxt(costOfStop)} do stop típico em cada ida e volta.`);
  } else if (costOfStop > 0.05) {
    con(8, `Custos de ${pctTxt(costOfStop)} do stop típico por ida e volta.`);
  } else pros.push(`Custos baixos: ${pctTxt(costOfStop)} do stop típico por ida e volta.`);

  const access = ACCESS[input.region][venue.id];
  if (access) {
    if (access.delta > 0) {
      score += access.delta;
      pros.push(access.text);
    } else if (access.delta < 0) con(-access.delta, access.text);
    else pros.push(access.text);
    if (access.blocker) blocker ??= access.text;
  }
  if (!own && spec.currency !== region.currency)
    con(8, `Sem conta em ${spec.currency}: o resultado passa por câmbio a cada trade.`);

  if (spec.kind === 'cfd')
    con(
      25,
      'CFD: você opera contra a corretora, com spread embutido e alavancagem; a maioria das contas de varejo perde dinheiro (aviso obrigatório na UE).',
    );
  if (venue.id === 'CFD_CRYPTO')
    con(20, 'Cripto 24 h: sem fechamento para parar e volatilidade de ~3% ao dia.');
  if (spec.kind === 'stock')
    con(
      10,
      'Ação isolada: notícia da empresa move o preço sem aviso e a liquidez muda de papel para papel.',
    );
  if (spec.sim.dailyVol < 0.007)
    con(10, `Movimento curto para day trade (~${pctTxt(spec.sim.dailyVol)} ao dia).`);

  const trades = input.practice?.[spec.symbol] ?? 0;
  if (trades >= 10) {
    score += Math.min(15, Math.floor(trades / 4));
    pros.push(
      `Você já tem ${trades} trades aqui${trades < 30 ? `: faltam ${30 - trades} para a amostra mínima de 30` : ''}.`,
    );
  }
  if (input.planMarkets.includes(spec.symbol)) {
    score += 5;
    pros.push('Já está no seu plano.');
  }

  return {
    symbol: spec.symbol,
    score,
    blocker,
    pros,
    cons: weighted.sort((a, b) => b.w - a.w).map((x) => x.text),
    stopPoints,
    stopMinor,
    accountCurrency: accCurrency,
    units,
    costOfStop,
    localHours: localHours(spec, region.timeZone, input.nowMs),
  };
}

/**
 * Ordena os mercados para o aluno e escolhe UM foco: o de maior pontuação entre os que cabem na
 * conta, têm custo razoável e estão ao alcance do país. Até 2 alternativas próximas; o resto é
 * "evitar por enquanto", com o motivo.
 */
export function rankMarkets(input: FocusInput): MarketFit[] {
  const fits = INSTRUMENTS.map((s) => fitOf(s, input)).sort(
    (a, b) => Number(a.blocker !== null) - Number(b.blocker !== null) || b.score - a.score,
  );
  const best = fits.find((f) => f.blocker === null);
  let alternatives = 0;
  return fits.map((f): MarketFit => {
    if (f.blocker !== null || !best) return { ...f, verdict: 'evitar' };
    if (f === best) return { ...f, verdict: 'foco' };
    // alternativa só se estiver perto do foco e sem ressalva grave (CFD, cripto, fora do país)
    if (alternatives < 2 && f.score >= best.score - 25 && f.score >= 80) {
      alternatives++;
      return { ...f, verdict: 'alternativa' };
    }
    return { ...f, verdict: 'evitar' };
  });
}

/** Região padrão pelo idioma da interface (pt-PT ⇒ Portugal; o resto, Brasil). */
export function regionFromLocale(locale: string): HomeRegion {
  return locale.toLowerCase() === 'pt-pt' ? 'PT' : 'BR';
}
