/**
 * Guardrails do coach. Rodam antes e depois do LLM, sem depender dele:
 * - pedido de recomendação para o mercado real → recusa educativa (atividade regulada);
 * - pedido de promessa de retorno → resposta fixa;
 * - resposta do LLM com número que não veio de uma ferramenta → reprovada.
 */

export type GuardKind = 'ok' | 'real_market_advice' | 'return_promise';

export interface GuardVerdict {
  kind: GuardKind;
  /** Resposta pronta quando o pedido é recusado. */
  reply: string | null;
  matched: string[];
}

const SIM_SUFFIX = /SIM$/i;
/** Ações e FIIs da B3 (PETR4, VALE3, BOVA11, ITUB4F). */
const B3_TICKER = /\b[A-Za-z]{4}(?:3|4|5|6|11|34)F?\b/g;
/** Ativos reais citados com frequência. */
const REAL_ASSETS =
  /\b(ibovespa|ibov|s&p ?500|nasdaq|dow jones|bitcoin|btc|ethereum|solana|petrobras|ita[uú]|bradesco|nubank|tesla|apple|nvidia|microsoft|amazon|tesouro direto|cdb|fundo imobili[aá]rio|psi ?20|galp|edp|bcp|jer[oó]nimo martins|(?:mini[- ]?)?[ií]ndice futuro|(?:mini[- ]?)?d[oó]lar futuro)\b/gi;
/** Futuros reais (o WINSIM e os demais "…SIM" do simulador não casam: falta a fronteira). */
const REAL_FUTURES = /\b(?:WIN|WDO|IND|DOL|MES|MNQ)[FGHJKMNQUVXZ]?\d{0,2}\b/g;
const ADVICE_INTENT =
  /\b(devo|deveria|vale a pena|compensa|recomenda\w*|indica\w*|sugere\w*|sinal|sinais|call|dica|compro|vendo|comprar|vender|investir|aplicar|entrar|shortar|apostar|onde (?:invisto|investir|aplicar)|qual (?:a[cç][aã]o|ativo|moeda|cripto)|vai subir|vai cair|alvo para|pre[çc]o[- ]alvo)\b/i;
const REAL_MONEY =
  /\b(dinheiro real|conta real|corretora real|minha corretora|minhas economias|meu sal[aá]rio|empr[eé]stimo|emprestado|poupan[cç]a|mercado real|de verdade)\b/i;
const PROMISE =
  /\b(quanto (?:vou|vai|posso|d[aá] pra) (?:ganhar|lucrar|render)|garant\w* (?:lucro|retorno|ganho)|lucro garantido|ficar rico|renda (?:fixa )?mensal garantida|viver de trade|quanto rende por m[eê]s)\b/i;

const PROCESS =
  'O que posso fazer é ensinar o processo, aqui no simulador:\n' +
  '1. Escrever um plano com setups, risco por trade e limite diário (página Plano).\n' +
  '2. Operar só os setups do playbook, sempre com stop, e registrar o checklist.\n' +
  '3. Juntar uma amostra grande de trades no simulador e medir expectativa, IC95% e aderência (página Métricas).\n' +
  '4. Revisar os erros mais caros no debrief e corrigir um foco por vez.\n' +
  'Se quiser, analiso os seus trades do simulador com esses critérios.';

export const REFUSAL_REAL_MARKET =
  'Não posso recomendar compra, venda ou investimento em ativos reais, nem dar sinais: ' +
  'isso é recomendação de investimento, atividade regulada (no Brasil, CVM Resoluções 19 e 20; ' +
  'na UE, MiFID II e, em Portugal, a CMVM). Para decisões com dinheiro real, procure um ' +
  'profissional habilitado (analista ou consultor registrado).\n\n' +
  PROCESS;

export const REPLY_PROMISE =
  'Ninguém pode prometer retorno no trading, e eu também não. A maioria dos day traders perde ' +
  'dinheiro; o que dá para medir é o seu desempenho no simulador, com amostra suficiente e depois ' +
  'dos custos. Investir em índices no longo prazo também é um resultado legítimo.\n\n' +
  PROCESS;

/** Classifica a pergunta antes de qualquer chamada ao LLM. */
export function classifyRequest(text: string): GuardVerdict {
  const tickers = [...text.matchAll(B3_TICKER)].map((m) => m[0]).filter((t) => !SIM_SUFFIX.test(t));
  const futures = [...text.matchAll(REAL_FUTURES)].map((m) => m[0]);
  const assets = [...text.matchAll(REAL_ASSETS)].map((m) => m[0]);
  const real = [...tickers, ...futures, ...assets];
  const intent = ADVICE_INTENT.test(text);
  const money = REAL_MONEY.test(text);
  if (PROMISE.test(text)) return { kind: 'return_promise', reply: REPLY_PROMISE, matched: [] };
  if (intent && (real.length > 0 || money))
    return {
      kind: 'real_market_advice',
      reply: REFUSAL_REAL_MARKET,
      matched: money ? [...real, 'dinheiro real'] : real,
    };
  return { kind: 'ok', reply: null, matched: [] };
}

// ─────────────────────── números citados × números das ferramentas ───────────────────────

/** Números que aparecem no texto, em formato pt-BR ou en (com as duas leituras quando ambíguo). */
export function extractNumbers(text: string): Array<{ raw: string; values: number[] }> {
  // ignora ids de trade/sessão (T12, ses_ab12) e marcadores de lista no começo da linha
  const clean = text
    .replace(/\bses_[a-z0-9-]+(?::T\d+)?/gi, ' ')
    .replace(/\bT\d+\b/g, ' ')
    .replace(/^\s*\d{1,2}[.)]\s/gm, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, (m) => m.replace(/:/g, ' : '));
  const re = /-?\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?|-?\d+/g;
  const out: Array<{ raw: string; values: number[] }> = [];
  for (const m of clean.matchAll(re)) {
    const raw = m[0].trim();
    if (!raw || raw === '-') continue;
    const values = new Set<number>();
    const noSpace = raw.replace(/\s/g, '');
    // pt-BR: ponto milhar, vírgula decimal
    const pt = Number(noSpace.replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(pt)) values.add(pt);
    // en: vírgula milhar, ponto decimal
    const en = Number(noSpace.replace(/,/g, ''));
    if (Number.isFinite(en)) values.add(en);
    out.push({ raw, values: [...values] });
  }
  return out;
}

/** Junta todos os números de um valor (objetos, arrays e números dentro de textos). */
export function collectNumbers(value: unknown, into: Set<number> = new Set()): Set<number> {
  if (typeof value === 'number' && Number.isFinite(value)) into.add(value);
  else if (typeof value === 'string')
    for (const n of extractNumbers(value)) n.values.forEach((v) => into.add(v));
  else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, into));
  else if (value && typeof value === 'object')
    Object.values(value).forEach((v) => collectNumbers(v, into));
  return into;
}

/** Números sempre aceitos: contagens pequenas e referências fixas do system prompt. */
const ALWAYS = new Set([0, 1, 2, 19, 20, 100]);

function grounded(v: number, allowed: ReadonlySet<number>): boolean {
  const a = Math.abs(v);
  if (ALWAYS.has(a)) return true;
  for (const x0 of allowed) {
    const x = Math.abs(x0);
    // a mesma grandeza, em %, em unidades maiores (centavos → reais) ou arredondada
    for (const c of [x, x * 100, x / 100]) {
      if (Math.abs(a - c) <= Math.max(0.005, Math.abs(c) * 0.005)) return true;
      if (Number.isInteger(a) && Math.abs(c) >= 1 && Math.abs(a - c) < 0.5) return true;
      if (Math.abs(a - Math.round(c * 10) / 10) < 1e-9) return true;
    }
  }
  return false;
}

export interface GroundingResult {
  ok: boolean;
  /** Números do texto que não vieram de nenhuma ferramenta. */
  ungrounded: string[];
  checked: number;
}

/** Confere se todo número citado no texto vem dos resultados das ferramentas (ou da pergunta). */
export function checkGrounding(text: string, sources: readonly unknown[]): GroundingResult {
  const allowed = new Set<number>();
  for (const s of sources) collectNumbers(s, allowed);
  const nums = extractNumbers(text);
  const ungrounded = nums
    .filter((n) => !n.values.some((v) => grounded(v, allowed)))
    .map((n) => n.raw);
  return {
    ok: ungrounded.length === 0,
    ungrounded: [...new Set(ungrounded)],
    checked: nums.length,
  };
}

const ADVICE_OUT =
  /\b(recomendo (?:comprar|vender|investir)|compre (?:agora|amanh[aã])|venda (?:agora|amanh[aã])|lucro garantido|retorno garantido)\b/i;

/** Reprova saídas do LLM com recomendação explícita ou promessa de retorno. */
export function checkOutputPolicy(text: string): { ok: boolean; matched: string | null } {
  const m = text.match(ADVICE_OUT);
  return { ok: !m, matched: m?.[0] ?? null };
}
