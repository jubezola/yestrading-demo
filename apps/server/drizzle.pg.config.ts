import { defineConfig } from 'drizzle-kit';

/** Migrações do Postgres (modo SaaS), geradas do esquema SQLite por `src/db/schema-pg.ts`. */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema-pg.ts',
  out: './drizzle-pg',
});
