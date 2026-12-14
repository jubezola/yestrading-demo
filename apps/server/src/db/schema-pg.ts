import { getTableColumns, getTableName, type Column } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  pgTable,
  text,
  uniqueIndex,
  type PgColumnBuilderBase,
} from 'drizzle-orm/pg-core';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as sqlite from './schema';

/**
 * Esquema Postgres (modo SaaS) gerado a partir do esquema SQLite, que continua sendo a fonte
 * única: mesmos nomes de tabela, coluna e índice. Inteiros viram `bigint` (milissegundos e
 * valores em unidades mínimas passam de 2^31), `real` vira `double precision` e o inteiro em
 * modo booleano vira `boolean`. Os valores chegam ao código com os mesmos tipos de JS.
 */
function column(c: Column): PgColumnBuilderBase {
  let b;
  switch (c.columnType) {
    case 'SQLiteText':
      b = c.enumValues?.length ? text(c.name, { enum: c.enumValues as [string] }) : text(c.name);
      break;
    case 'SQLiteInteger':
      b = bigint(c.name, { mode: 'number' });
      break;
    case 'SQLiteBoolean':
      b = boolean(c.name);
      break;
    case 'SQLiteReal':
      b = doublePrecision(c.name);
      break;
    default:
      throw new Error(`schema-pg: tipo de coluna sem mapeamento: ${c.columnType} (${c.name})`);
  }
  if (c.primary) b = b.primaryKey();
  if (c.notNull && !c.primary) b = b.notNull();
  if (c.hasDefault && c.default !== undefined) b = b.default(c.default as never);
  return b;
}

function toPg<T extends SQLiteTable>(t: T): T {
  const cols = getTableColumns(t);
  const cfg = getTableConfig(t);
  const byName = (name: string) => Object.keys(cols).find((k) => cols[k]!.name === name)!;
  const built = pgTable(
    getTableName(t),
    Object.fromEntries(Object.entries(cols).map(([k, c]) => [k, column(c)])),
    (pt) =>
      cfg.indexes.map((ix) => {
        const on = ix.config.columns.map((c) => pt[byName((c as Column).name)]!);
        const mk = ix.config.unique ? uniqueIndex : index;
        return mk(ix.config.name).on(...(on as [never]));
      }),
  );
  // mesmo formato de objeto que a tabela SQLite: o Store usa as duas sem distinção
  return built as unknown as T;
}

export const users = toPg(sqlite.users);
export const authSessions = toPg(sqlite.authSessions);
export const mentorships = toPg(sqlite.mentorships);
export const mentorInvites = toPg(sqlite.mentorInvites);
export const journalComments = toPg(sqlite.journalComments);
export const datasets = toPg(sqlite.datasets);
export const accounts = toPg(sqlite.accounts);
export const sessions = toPg(sqlite.sessions);
export const orders = toPg(sqlite.orders);
export const fills = toPg(sqlite.fills);
export const trades = toPg(sqlite.trades);
export const ledgerEntries = toPg(sqlite.ledgerEntries);
export const plans = toPg(sqlite.plans);
export const journalEntries = toPg(sqlite.journalEntries);
export const trainingState = toPg(sqlite.trainingState);
export const flashcards = toPg(sqlite.flashcards);
export const syncResults = toPg(sqlite.syncResults);
export const consents = toPg(sqlite.consents);
export const subscriptions = toPg(sqlite.subscriptions);
export const billingEvents = toPg(sqlite.billingEvents);
export const llmUsage = toPg(sqlite.llmUsage);
export const emailTokens = toPg(sqlite.emailTokens);
