import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const SERVER = process.env.YES_SERVER_URL ?? 'http://127.0.0.1:4310';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SHIMS = '../server/src/browser/shims/';

/** No navegador, o `./db` do servidor (libsql/pg) vira o PGlite gravado no IndexedDB. */
function browserDb(): Plugin {
  const target = at('../server/src/browser/db.ts');
  return {
    name: 'yes-browser-db',
    enforce: 'pre',
    resolveId(source, importer) {
      const from = importer?.replace(/\\/g, '/') ?? '';
      if (/(^|\/)db$/.test(source) && from.includes('/server/src/') && !from.includes('/browser/'))
        return target;
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  /** Build sem servidor (`--mode browser`): o servidor inteiro roda na página, banco no navegador. */
  const BROWSER_BACKEND = mode === 'browser' || process.env.VITE_BROWSER_BACKEND === '1';
  return {
    define: BROWSER_BACKEND
      ? { 'import.meta.env.VITE_BROWSER_BACKEND': JSON.stringify('1') }
      : {},
    plugins: [react(), tailwindcss(), ...(BROWSER_BACKEND ? [browserDb()] : [])],
    resolve: {
      alias: BROWSER_BACKEND
        ? [
            {
              find: '@yestrading/server/browser',
              replacement: at('../server/src/browser/index.ts'),
            },
            { find: /^node:fs\/promises$/, replacement: at(`${SHIMS}fs.ts`) },
            { find: /^node:fs$/, replacement: at(`${SHIMS}fs.ts`) },
            { find: /^node:path$/, replacement: at(`${SHIMS}path.ts`) },
            { find: /^node:url$/, replacement: at(`${SHIMS}url.ts`) },
            { find: /^node:crypto$/, replacement: at(`${SHIMS}crypto.ts`) },
            { find: /^fastify$/, replacement: at(`${SHIMS}fastify.ts`) },
            { find: /^@fastify\/.+$/, replacement: at(`${SHIMS}noop-plugin.ts`) },
            {
              find: /^(nodemailer|stripe|pg|@libsql\/client)$/,
              replacement: at(`${SHIMS}unavailable.ts`),
            },
          ]
        : [{ find: '@yestrading/server/browser', replacement: at('./src/lib/no-backend.ts') }],
    },
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    build: { chunkSizeWarningLimit: 4000 },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: SERVER, changeOrigin: false },
        '/ws': { target: SERVER.replace(/^http/, 'ws'), ws: true, changeOrigin: false },
      },
    },
  };
});
