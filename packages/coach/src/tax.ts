/**
 * Simulador fiscal EDUCATIVO sobre o resultado simulado. Não é aconselhamento fiscal.
 * Todos os parâmetros são editáveis; as regras resumem o anexo de domínio (docs/dominio.md).
 */
export const TAX_DISCLAIMER =
  'Estimativa educativa sobre resultado simulado, não é aconselhamento fiscal.';

export interface TaxTrade {
  /** Fim do trade (epoch ms) e data no fuso da bolsa (YYYY-MM-DD). */
  closeAt: number;
  date: string;
  /** Resultado líquido na moeda do cálculo, em unidades mínimas. */
  netMinor: number;
}

// ─────────────────────────────── Brasil ───────────────────────────────

export interface BrTaxParams {
  /** Alíquota de day trade (20%). */
  rate: number;
  /** IRRF ("dedo-duro") de day trade: 1% sobre o resultado positivo do dia. */
  irrfRate: number;
  /** DARF abaixo deste valor não é pago e acumula para o mês seguinte (R$10). */
  minDarfMinor: number;
}

export const BR_DEFAULTS: BrTaxParams = { rate: 0.2, irrfRate: 0.01, minDarfMinor: 10_00 };

export interface BrMonthResult {
  month: string;
  resultMinor: number;
  /** Prejuízo de day trade acumulado de meses anteriores usado/entrando no mês. */
  carriedLossInMinor: number;
  carriedLossOutMinor: number;
  taxableMinor: number;
  grossTaxMinor: number;
  irrfMinor: number;
  /** Imposto devido no mês depois de abater o IRRF. */
  taxDueMinor: number;
  /** IRRF maior que o imposto: sobra para compensar depois. */
  irrfToCarryMinor: number;
  /** Valor do DARF a pagar (0 se abaixo do mínimo; o valor acumula). */
  darfMinor: number;
  darfCarryMinor: number;
  darfCode: '6015';
  dueNote: string;
}

/**
 * Day trade no Brasil, mês a mês: 20% sobre o resultado líquido mensal, compensando prejuízo
 * de day trade de meses anteriores (só com lucro de day trade), menos o IRRF de 1% retido
 * nos dias com resultado positivo. DARF código 6015 até o último dia útil do mês seguinte.
 */
export function brDayTradeByMonth(
  trades: readonly TaxTrade[],
  params: BrTaxParams = BR_DEFAULTS,
  opts: { carriedLossMinor?: number } = {},
): BrMonthResult[] {
  const byMonth = new Map<string, TaxTrade[]>();
  for (const t of trades) {
    const m = t.date.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), t]);
  }
  let carried = opts.carriedLossMinor ?? 0;
  let darfCarry = 0;
  let irrfCarry = 0;
  const out: BrMonthResult[] = [];
  for (const month of [...byMonth.keys()].sort()) {
    const ts = byMonth.get(month)!;
    const result = ts.reduce((a, t) => a + t.netMinor, 0);
    const byDay = new Map<string, number>();
    for (const t of ts) byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.netMinor);
    const irrf = [...byDay.values()].reduce(
      (a, d) => a + (d > 0 ? Math.round(d * params.irrfRate) : 0),
      0,
    );
    const carriedIn = carried;
    const taxable = Math.max(0, result - carried);
    carried = result < 0 ? carried - result : Math.max(0, carried - result);
    const grossTax = Math.round(taxable * params.rate);
    const irrfAvail = irrf + irrfCarry;
    const taxDue = Math.max(0, grossTax - irrfAvail);
    irrfCarry = Math.max(0, irrfAvail - grossTax);
    const toPay = taxDue + darfCarry;
    const darf = toPay >= params.minDarfMinor ? toPay : 0;
    darfCarry = toPay >= params.minDarfMinor ? 0 : toPay;
    out.push({
      month,
      resultMinor: result,
      carriedLossInMinor: carriedIn,
      carriedLossOutMinor: carried,
      taxableMinor: taxable,
      grossTaxMinor: grossTax,
      irrfMinor: irrf,
      taxDueMinor: taxDue,
      irrfToCarryMinor: irrfCarry,
      darfMinor: darf,
      darfCarryMinor: darfCarry,
      darfCode: '6015',
      dueNote: 'Vencimento: último dia útil do mês seguinte.',
    });
  }
  return out;
}

// ────────────────────────────── Portugal ──────────────────────────────

export interface PtTaxParams {
  /** Taxa autónoma sobre mais-valias (28%). */
  autonomousRate: number;
  /** Último escalão do IRS (rendimentos de 2026): €86.634, em cêntimos. */
  topBracketMinor: number;
  /** Taxa marginal estimada do contribuinte, usada se houver englobamento. */
  marginalRate: number;
}

export const PT_DEFAULTS: PtTaxParams = {
  autonomousRate: 0.28,
  topBracketMinor: 86_634_00,
  marginalRate: 0.48,
};

export interface PtYearResult {
  year: string;
  balanceMinor: number;
  /** Outros rendimentos coletáveis informados pelo usuário. */
  otherIncomeMinor: number;
  /** Ganhos de ativos detidos menos de 365 dias com rendimento no último escalão: englobamento obrigatório. */
  mandatoryEnglobamento: boolean;
  autonomousTaxMinor: number;
  englobamentoTaxMinor: number;
  regime: 'sem_imposto' | 'taxa_autonoma' | 'englobamento_obrigatorio';
  taxDueMinor: number;
  note: string;
}

/**
 * Portugal: saldo anual de mais-valias tributado a 28% (taxa autónoma) ou por englobamento.
 * Day trades são sempre de menos de 365 dias: se o rendimento coletável atingir o último escalão,
 * o englobamento é obrigatório. Prejuízos só se reportam (5 anos) optando pelo englobamento.
 */
export function ptYear(
  trades: readonly TaxTrade[],
  year: string,
  otherIncomeMinor: number,
  params: PtTaxParams = PT_DEFAULTS,
): PtYearResult {
  const balance = trades.filter((t) => t.date.startsWith(year)).reduce((a, t) => a + t.netMinor, 0);
  const base = { year, balanceMinor: balance, otherIncomeMinor };
  if (balance <= 0) {
    return {
      ...base,
      mandatoryEnglobamento: false,
      autonomousTaxMinor: 0,
      englobamentoTaxMinor: 0,
      regime: 'sem_imposto',
      taxDueMinor: 0,
      note: 'Saldo negativo ou nulo: sem imposto. O prejuízo só pode ser reportado nos 5 anos seguintes se optar pelo englobamento.',
    };
  }
  const mandatory = otherIncomeMinor + balance >= params.topBracketMinor;
  const autonomous = Math.round(balance * params.autonomousRate);
  const englob = Math.round(balance * params.marginalRate);
  return {
    ...base,
    mandatoryEnglobamento: mandatory,
    autonomousTaxMinor: autonomous,
    englobamentoTaxMinor: englob,
    regime: mandatory ? 'englobamento_obrigatorio' : 'taxa_autonoma',
    taxDueMinor: mandatory ? englob : autonomous,
    note: mandatory
      ? 'Rendimento no último escalão com ganhos de menos de 365 dias: englobamento obrigatório (estimado pela taxa marginal informada).'
      : 'Taxa autónoma de 28%. O englobamento é opcional e pode compensar se a sua taxa marginal for menor.',
  };
}
