import { convertMinor, type Currency, type FxConfig } from '@yestrading/shared';

/** Contas do razão. `cash` é a única conta do usuário; as demais são contrapartidas. */
export type LedgerAccount =
  | 'cash'
  | 'capital'
  | 'pnl'
  | 'fees:commission'
  | 'fees:exchange'
  | 'fees:flatten'
  | 'fx:clearing'
  | 'protection';

export interface Posting {
  account: LedgerAccount;
  currency: Currency;
  /** Unidades mínimas (inteiro). Positivo = débito na conta (aumenta o ativo `cash`). */
  amount: number;
}

export type LedgerKind =
  | 'opening'
  | 'realized_pnl'
  | 'commission'
  | 'exchange_fee'
  | 'flatten_fee'
  | 'negative_balance_protection';

export interface LedgerEntry {
  id: number;
  step: number;
  kind: LedgerKind;
  memo: string;
  tradeId?: string;
  postings: Posting[];
}

export class LedgerError extends Error {}

/**
 * Razão de dupla entrada. Cada lançamento soma zero em cada moeda; saldos saem só dos lançamentos.
 */
export class Ledger {
  readonly entries: LedgerEntry[] = [];
  private seq = 0;

  post(
    step: number,
    kind: LedgerKind,
    memo: string,
    postings: Posting[],
    tradeId?: string,
  ): LedgerEntry {
    const sums = new Map<Currency, number>();
    for (const p of postings) {
      if (!Number.isInteger(p.amount)) throw new LedgerError(`valor não inteiro em ${memo}`);
      sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount);
    }
    for (const [cur, s] of sums)
      if (s !== 0) throw new LedgerError(`lançamento desbalanceado em ${cur}: ${memo}`);
    const entry: LedgerEntry = {
      id: ++this.seq,
      step,
      kind,
      memo,
      postings,
      ...(tradeId ? { tradeId } : {}),
    };
    this.entries.push(entry);
    for (const p of postings) {
      const k = `${p.account}|${p.currency}`;
      this.balances.set(k, (this.balances.get(k) ?? 0) + p.amount);
    }
    return entry;
  }

  private readonly balances = new Map<string, number>();

  /** Saldo mantido incrementalmente (igual à soma dos lançamentos; verificado nos testes). */
  balance(account: LedgerAccount, currency: Currency): number {
    return this.balances.get(`${account}|${currency}`) ?? 0;
  }

  /** Recalcula o saldo a partir de todos os lançamentos (para auditoria e testes). */
  recomputeBalance(account: LedgerAccount, currency: Currency): number {
    let b = 0;
    for (const e of this.entries)
      for (const p of e.postings)
        if (p.account === account && p.currency === currency) b += p.amount;
    return b;
  }

  /**
   * Move um valor da contrapartida para o caixa da conta, convertendo moeda se preciso.
   * `amount` na moeda do instrumento: positivo entra no caixa, negativo sai.
   */
  transferToCash(args: {
    step: number;
    kind: LedgerKind;
    memo: string;
    counter: LedgerAccount;
    amount: number;
    from: Currency;
    to: Currency;
    fx: FxConfig;
    tradeId?: string;
  }): { entry: LedgerEntry | null; cashDelta: number } {
    const { amount, from, to, counter } = args;
    if (amount === 0) return { entry: null, cashDelta: 0 };
    let postings: Posting[];
    let cashDelta: number;
    if (from === to) {
      postings = [
        { account: counter, currency: from, amount: -amount },
        { account: 'cash', currency: to, amount },
      ];
      cashDelta = amount;
    } else {
      const conv = convertMinor(amount, from, to, args.fx);
      postings = [
        { account: counter, currency: from, amount: -amount },
        { account: 'fx:clearing', currency: from, amount },
        { account: 'fx:clearing', currency: to, amount: -conv.amount },
        { account: 'cash', currency: to, amount: conv.amount },
      ];
      cashDelta = conv.amount;
    }
    const entry = this.post(args.step, args.kind, args.memo, postings, args.tradeId);
    return { entry, cashDelta };
  }
}
