import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';

// .env na raiz do repositório (configuração do coach); as variáveis já definidas prevalecem
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/**
 * --serve-web: serve o front compilado (apps/web/dist) na mesma porta (pnpm start).
 * --lan: escuta na rede local e exige login (pnpm lan).
 * --saas (ou YES_MODE=saas): publicado na internet atrás de HTTPS (Docker; ver docs/deploy.md).
 */
const args = new Set(process.argv.slice(2));
const lan = args.has('--lan');
if (args.has('--saas')) process.env.YES_MODE = 'saas';
const saas = process.env.YES_MODE === 'saas';
const serveWeb = args.has('--serve-web') || lan || saas;
const host = lan ? '0.0.0.0' : (process.env.HOST ?? (saas ? '0.0.0.0' : '127.0.0.1'));
const port = Number(process.env.PORT ?? 4310);

const webDir = resolve(root, 'apps/web/dist');
if (serveWeb && !existsSync(resolve(webDir, 'index.html'))) {
  console.error(
    'Front não compilado: rode "pnpm start" (compila e sobe) ou "pnpm --filter @yestrading/web build".',
  );
  process.exit(1);
}

const app = await buildApp({
  logger: true,
  ...(serveWeb ? { serveWeb: webDir } : {}),
  ...(lan ? { auth: true } : {}),
});

try {
  await app.listen({ host, port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

if (saas)
  console.log(`
YeStrading (SaaS) ouvindo em ${host}:${port}
`);
else if (serveWeb) {
  const urls = [`http://127.0.0.1:${port}`];
  if (lan)
    for (const list of Object.values(networkInterfaces()))
      for (const a of list ?? [])
        if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${port}`);
  console.log(
    `\nYeStrading em ${urls.join('  ')}${lan ? '\nModo rede local: cada pessoa entra com a própria conta.' : ''}\n`,
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
