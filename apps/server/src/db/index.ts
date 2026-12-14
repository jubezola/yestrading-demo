import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import * as schema from './schema';
import * as schemaPg from './schema-pg';

export type Db = ReturnType<typeof drizzle<typeof schema>>;
export type Schema = typeof schema;
export type Dialect = 'sqlite' | 'pg';

export interface Database {
  /** Instância do Drizzle. No Postgres é a do driver `pg`/PGlite, com a mesma API de consulta. */
  db: Db;
  /** Tabelas do dialeto aberto (mesmos nomes de propriedade nos dois). */
  schema: Schema;
  dialect: Dialect;
  close(): Promise<void>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(HERE, '../../drizzle');
const MIGRATIONS_PG = resolve(HERE, '../../drizzle-pg');

/**
 * Abre o banco e aplica as migrações.
 * - `file:caminho.db` ou `:memory:`: SQLite via libsql (modo local, sem build tools no Windows).
 * - `postgres://...`: Postgres (modo SaaS).
 * - `pglite:memory` ou `pglite:pasta`: Postgres embutido (testes do dialeto Postgres).
 * Com `YES_TEST_PG=1`, os testes que pedem SQLite rodam no PGlite; com `YES_TEST_PG_URL`
 * (CI), cada banco de teste vira um banco novo nesse servidor Postgres.
 */
export async function openDb(url: string): Promise<Database> {
  const testPg = process.env.YES_TEST_PG_URL;
  if (testPg && (url === ':memory:' || url.startsWith('file:')))
    url = await freshTestDb(testPg, url);
  if (process.env.YES_TEST_PG === '1') {
    if (url === ':memory:') url = 'pglite:memory';
    else if (url.startsWith('file:')) url = `pglite:${url.slice(5)}.pg`;
  }
  if (/^postgres(ql)?:\/\//.test(url)) return openPostgres(url);
  if (url.startsWith('pglite:')) return openPglite(url.slice(7));

  if (url.startsWith('file:')) mkdirSync(dirname(resolve(url.slice(5))), { recursive: true });
  const client = createClient({ url });
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return { db, schema, dialect: 'sqlite', close: async () => client.close() };
}

/** Cria (uma vez por arquivo pedido) um banco no servidor de testes e devolve a URL dele. */
const testDbs = new Map<string, string>();
async function freshTestDb(server: string, requested: string): Promise<string> {
  const known = requested === ':memory:' ? undefined : testDbs.get(requested);
  if (known) return known;
  const { default: pg } = await import('pg');
  const name = `yes_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(server);
  u.pathname = `/${name}`;
  if (requested !== ':memory:') testDbs.set(requested, u.toString());
  return u.toString();
}

async function openPostgres(url: string): Promise<Database> {
  const { default: pg } = await import('pg');
  const { drizzle: drizzlePg } = await import('drizzle-orm/node-postgres');
  const { migrate: migratePg } = await import('drizzle-orm/node-postgres/migrator');
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.YES_PG_POOL ?? 10) });
  const db = drizzlePg(pool, { schema: schemaPg });
  await migratePg(db, { migrationsFolder: MIGRATIONS_PG });
  return { db: db as unknown as Db, schema: schemaPg, dialect: 'pg', close: () => pool.end() };
}

async function openPglite(where: string): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
  const { migrate: migratePglite } = await import('drizzle-orm/pglite/migrator');
  let client;
  if (where === 'memory') client = new PGlite();
  else {
    mkdirSync(resolve(where), { recursive: true });
    client = new PGlite(resolve(where));
  }
  const db = drizzlePglite(client, { schema: schemaPg });
  await migratePglite(db, { migrationsFolder: MIGRATIONS_PG });
  return { db: db as unknown as Db, schema: schemaPg, dialect: 'pg', close: () => client.close() };
}

export { schema };
