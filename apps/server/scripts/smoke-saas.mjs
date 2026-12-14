// Teste de fumaça do modo SaaS contra um servidor já rodando (CI: a imagem Docker + Postgres).
// Uso: node apps/server/scripts/smoke-saas.mjs http://127.0.0.1:8080
import { WebSocket } from 'ws';

const base = process.argv[2] ?? 'http://127.0.0.1:8080';
const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const fail = (msg) => {
  console.error(`FALHOU: ${msg}`);
  process.exit(1);
};
const ok = (msg) => console.log(`ok  ${msg}`);

// espera o servidor subir (migrações no Postgres)
let health;
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`${base}/api/health`);
    if (r.ok) {
      health = await r.json();
      break;
    }
  } catch {
    /* ainda subindo */
  }
  await new Promise((r) => setTimeout(r, 1000));
}
if (!health) fail('servidor não respondeu /api/health em 60 s');
ok(`health ${health.version}`);

const me = await (await fetch(`${base}/api/auth/me`)).json();
if (!me.saas || me.mode !== 'login') fail(`modo inesperado: ${JSON.stringify(me)}`);
ok('modo SaaS com login');

const username = `smoke${Date.now().toString(36)}`;
const reg = await fetch(`${base}/api/auth/register`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({
    username,
    email: `${username}@smoke.test`,
    name: 'Smoke',
    password: 'senha-forte-123',
    role: 'aluno',
    consents: { terms: true, privacy: true, risk: true, emotionalData: false },
  }),
});
if (!reg.ok) fail(`cadastro ${reg.status}: ${await reg.text()}`);
const setCookie = reg.headers.get('set-cookie') ?? '';
if (!/HttpOnly/i.test(setCookie) || !/Secure/i.test(setCookie))
  fail(`cookie sem HttpOnly/Secure: ${setCookie}`);
const cookie = setCookie.split(';')[0];
ok('cadastro com cookie HttpOnly + Secure');

const accounts = await (await fetch(`${base}/api/accounts`, { headers: { cookie } })).json();
if (!Array.isArray(accounts) || accounts.length !== 3) fail('contas padrão não criadas');
ok('contas padrão no Postgres');

const page = await fetch(`${base}/`);
const csp = page.headers.get('content-security-policy') ?? '';
if (!page.ok || !csp.includes("default-src 'self'")) fail('front sem CSP');
if (!(await page.text()).includes('<div id="root">')) fail('index.html inesperado');
ok('front compilado com CSP');

const wsUrl = base.replace(/^http/, 'ws') + '/ws';
const first = await new Promise((resolve, reject) => {
  const ws = new WebSocket(wsUrl, { headers: { cookie, origin: base } });
  const t = setTimeout(() => reject(new Error('sem mensagem do WS em 10 s')), 10_000);
  ws.on('message', (data) => {
    clearTimeout(t);
    ws.close();
    resolve(JSON.parse(String(data)));
  });
  ws.on('error', reject);
}).catch((e) => fail(e.message));
ok(`WebSocket: ${first.type}`);

const legal = await (await fetch(`${base}/api/legal`)).json();
if (!legal.legal?.name || !legal.versions?.terms) fail('textos legais sem controlador');
ok(`controlador dos dados: ${legal.legal.name}`);

const del = await fetch(`${base}/api/account`, {
  method: 'DELETE',
  headers: { ...H, cookie },
  body: JSON.stringify({ password: 'senha-forte-123', confirm: 'EXCLUIR' }),
});
if (!del.ok) fail(`exclusão da conta ${del.status}`);
if ((await fetch(`${base}/api/accounts`, { headers: { cookie } })).status !== 401)
  fail('sessão continuou válida depois da exclusão');
ok('conta excluída (LGPD/RGPD)');
console.log('fumaça do SaaS: tudo certo');
