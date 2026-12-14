import { mkdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

/**
 * `pnpm backup`: cópia consistente do banco (VACUUM INTO), mesmo com o servidor rodando.
 * Grava em data/backups/yestrading-AAAA-MM-DD-HHMM.db.
 */
if (/^postgres(ql)?:\/\//.test(process.env.YES_DB_URL ?? '')) {
  console.error(
    'YES_DB_URL aponta para Postgres: use o backup do provedor ou `pg_dump` (ver docs/deploy.md).',
  );
  process.exit(1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const dbFile = process.env.YES_DB_URL?.replace(/^file:/, '') ?? resolve(root, 'data/yestrading.db');
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const out = resolve(root, 'data/backups', `yestrading-${stamp}.db`);
mkdirSync(dirname(out), { recursive: true });
const client = createClient({ url: `file:${dbFile.split(sep).join('/')}` });
await client.execute({ sql: 'VACUUM INTO ?', args: [out] });
client.close();
console.log(`Backup gravado em ${out}`);
