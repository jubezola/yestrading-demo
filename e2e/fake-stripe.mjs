// Stripe falso para o E2E do SaaS: responde às chamadas que o SDK oficial faz (preços, cliente,
// Checkout, portal, assinatura) e envia webhooks assinados como o Stripe (Stripe-Signature com
// HMAC-SHA256). As páginas /pay e /portal fazem o papel das páginas hospedadas do Stripe.
import { createHmac } from 'node:crypto';
import http from 'node:http';

const port = Number(process.env.FAKE_STRIPE_PORT ?? 4324);
const base = `http://127.0.0.1:${port}`;
const webhookUrl = process.env.FAKE_STRIPE_WEBHOOK ?? 'http://127.0.0.1:4325/api/billing/webhook';
const secret = process.env.FAKE_STRIPE_SECRET ?? 'whsec_e2e';

let seq = 0;
const id = (p) => `${p}_${++seq}`;
const sessions = new Map();
const subs = new Map();
const PRICES = {
  price_brl: { currency: 'brl', unit_amount: 4990 },
  price_eur: { currency: 'eur', unit_amount: 990 },
};

function subObject(s) {
  return {
    id: s.id,
    object: 'subscription',
    customer: s.customer,
    status: s.status,
    cancel_at_period_end: s.cancelAtPeriodEnd,
    items: { object: 'list', data: [{ object: 'subscription_item', current_period_end: s.end }] },
  };
}

async function sendWebhook(type, object) {
  const payload = JSON.stringify({ id: id('evt'), object: 'event', type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  const r = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
    body: payload,
  });
  if (!r.ok) console.error(`webhook ${type}: ${r.status} ${await r.text()}`);
}

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const page = (res, title, action, button) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title></head>` +
      `<body><main><h1>${title}</h1><p>Página de teste no lugar da página hospedada do Stripe.</p>` +
      `<form method="post" action="${action}"><button type="submit">${button}</button></form></main></body></html>`,
  );
};
const redirect = (res, to) => {
  res.writeHead(303, { location: to });
  res.end();
};

http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      const url = new URL(req.url, base);
      const form = new URLSearchParams(raw);
      const p = url.pathname;
      let m;
      try {
        if (req.method === 'GET' && (m = p.match(/^\/v1\/prices\/(\w+)$/))) {
          const pr = PRICES[m[1]];
          return pr
            ? json(res, 200, { id: m[1], object: 'price', ...pr, recurring: { interval: 'month' } })
            : json(res, 404, { error: { message: 'No such price' } });
        }
        if (req.method === 'POST' && p === '/v1/customers')
          return json(res, 200, { id: id('cus'), object: 'customer', name: form.get('name') });
        if (req.method === 'POST' && p === '/v1/checkout/sessions') {
          if (form.has('payment_method_types[0]'))
            return json(res, 400, { error: { message: 'payment_method_types não deveria vir' } });
          const s = {
            id: id('cs'),
            customer: form.get('customer'),
            success: form.get('success_url'),
          };
          sessions.set(s.id, s);
          return json(res, 200, {
            id: s.id,
            object: 'checkout.session',
            url: `${base}/pay/${s.id}`,
          });
        }
        if ((m = p.match(/^\/pay\/(\w+)$/))) {
          const s = sessions.get(m[1]);
          if (!s) return json(res, 404, {});
          if (req.method === 'GET') return page(res, 'Pagamento de teste', p, 'Pagar');
          const sub = {
            id: id('sub'),
            customer: s.customer,
            status: 'active',
            cancelAtPeriodEnd: false,
            end: Math.floor(Date.now() / 1000) + 30 * 86400,
          };
          subs.set(sub.id, sub);
          await sendWebhook('checkout.session.completed', {
            id: s.id,
            object: 'checkout.session',
            subscription: sub.id,
          });
          return redirect(res, s.success);
        }
        if ((m = p.match(/^\/v1\/subscriptions\/(\w+)$/))) {
          const s = subs.get(m[1]);
          if (!s) return json(res, 404, { error: { message: 'No such subscription' } });
          if (req.method === 'DELETE') s.status = 'canceled';
          return json(res, 200, subObject(s));
        }
        if (req.method === 'POST' && p === '/v1/billing_portal/sessions') {
          const q = new URLSearchParams({ return: form.get('return_url') ?? '' });
          return json(res, 200, { url: `${base}/portal/${form.get('customer')}?${q}` });
        }
        if ((m = p.match(/^\/portal\/(\w+)$/))) {
          if (req.method === 'GET')
            return page(
              res,
              'Portal do cliente de teste',
              `${p}${url.search}`,
              'Cancelar assinatura',
            );
          const s = [...subs.values()].find((x) => x.customer === m[1]);
          if (s) {
            s.cancelAtPeriodEnd = true;
            await sendWebhook('customer.subscription.updated', subObject(s));
          }
          return redirect(res, url.searchParams.get('return') ?? '/');
        }
        json(res, 404, { error: { message: `rota falsa inexistente: ${req.method} ${p}` } });
      } catch (e) {
        json(res, 500, { error: { message: String(e) } });
      }
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`stripe falso em ${port}`));
