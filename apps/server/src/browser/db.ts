/**
 * Banco do servidor no navegador: Postgres embutido (PGlite) gravado no IndexedDB, com o mesmo
 * esquema e as mesmas migrações do modo SaaS (`drizzle-pg`).
 */
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schemaPg from '../db/schema-pg';
import type { Database, Db, Schema } from '../db';

const MIGRATIONS = import.meta.glob('../../drizzle-pg/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export async function openDb(url: string): Promise<Database> {
  const client = url === 'memory' ? new PGlite() : new PGlite(`idb://${url}`);
  await client.exec(
    'CREATE TABLE IF NOT EXISTS "__yes_migrations" ("name" text PRIMARY KEY, "at" bigint NOT NULL)',
  );
  const done = new Set(
    (await client.query<{ name: string }>('SELECT name FROM "__yes_migrations"')).rows.map(
      (r) => r.name,
    ),
  );
  for (const [file, sql] of Object.entries(MIGRATIONS).sort(([a], [b]) => a.localeCompare(b))) {
    const name = file.split('/').pop()!;
    if (done.has(name)) continue;
    await client.transaction(async (tx) => {
      for (const stmt of sql.split('--> statement-breakpoint'))
        if (stmt.trim()) await tx.exec(stmt);
      await tx.query('INSERT INTO "__yes_migrations" (name, at) VALUES ($1, $2)', [
        name,
        Date.now(),
      ]);
    });
  }
  const db = drizzle(client, { schema: schemaPg });
  return {
    db: db as unknown as Db,
    schema: schemaPg as unknown as Schema,
    dialect: 'pg',
    close: () => client.close(),
  };
}
