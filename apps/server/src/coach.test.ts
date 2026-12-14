import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SimSession } from '@yestrading/engine';
import type { CoachStreamEvent } from '@yestrading/shared';
import { buildApp } from './app';
import type { CoachEnv } from './coach/service';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const CHECKLIST = {
  setupId: 'pullback',
  reason: 'recuo na EMA com volume menor',
  confidence: 3,
  emotion: 'calm',
} as const;
const RULES: CoachEnv = {
  provider: 'rules',
  model: null,
  ollamaUrl: 'http://127.0.0.1:1',
  openaiUrl: 'http://127.0.0.1:1/v1',
  openaiKey: null,
  anthropicKey: null,
};

/** Um pregão de WINSIM com um trade: bracket, stop afastado depois da entrada e fim do pregão. */
async function tradedApp(coach: CoachEnv, coachFetch?: typeof fetch) {
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-coach'),
    coach,
    ...(coachFetch ? { coachFetch } : {}),
  });
  const accs = (await app.inject({ method: 'GET', url: '/api/accounts' })).json();
  const brl = accs.find((a: { currency: string }) => a.currency === 'BRL');
  const mgr = app.manager;
  expect(
    (
      await mgr.startSession('local', {
        symbol: 'WINSIM',
        seed: 'coach-e2e',
        accountId: brl.id,
        speed: 60,
      })
    ).ok,
  ).toBe(true);
  for (let i = 0; i < 400; i++) mgr.tick(); // ~20 min de pregão
  const sim = (mgr as unknown as { live: Map<string, { sim: SimSession }> }).live.get('local')!.sim;
  const last = sim.last * sim.spec.tickSize;
  const placed = mgr.command('local', {
    type: 'order.place',
    requestId: 'r1',
    checklist: CHECKLIST,
    order: {
      kind: 'bracket',
      side: 'buy',
      qty: 1,
      entryType: 'market',
      stop: last - 300,
      target: last + 600,
      tif: 'day',
    },
  });
  expect(placed).toMatchObject({ ok: true });
  mgr.tick();
  const stop = [...sim.orders.values()].find((o) => o.role === 'stop' && o.status === 'working')!;
  const moved = mgr.command('local', {
    type: 'order.modify',
    requestId: 'r2',
    id: stop.id,
    stop: (stop.stop! - 40) * sim.spec.tickSize,
  });
  expect(moved).toMatchObject({ ok: true });
  for (let i = 0; i < 40_000 && mgr.hasLive('local'); i++) mgr.tick();
  await new Promise((r) => setTimeout(r, 100));
  const journal = (await app.inject({ method: 'GET', url: '/api/journal' })).json();
  expect(journal).toHaveLength(1);
  return journal[0] as { id: string; tradeId: string; r: number; netAccountMinor: number };
}

async function chat(question: string): Promise<CoachStreamEvent[]> {
  const res = await app!.inject({
    method: 'POST',
    url: '/api/coach/chat',
    headers: H,
    payload: { question },
  });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toMatch(/ndjson/);
  return res.body
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as CoachStreamEvent);
}
const finalOf = (ev: CoachStreamEvent[]) => {
  const f = ev.at(-1)!;
  if (f.type !== 'final') throw new Error(JSON.stringify(f));
  return f;
};

describe('coach no servidor (modo só regras)', () => {
  it('análise pós-trade, debrief e chat com números do motor', async () => {
    const rec = await tradedApp(RULES);

    const status = (await app!.inject({ method: 'GET', url: '/api/coach/status' })).json();
    expect(status).toMatchObject({ provider: 'rules', active: 'rules', remote: false });

    const a = (await app!.inject({ method: 'GET', url: `/api/coach/trade/${rec.id}` })).json();
    expect(a.tradeId).toBe(rec.tradeId);
    expect(a.entryContext).not.toBeNull();
    // o stop afastado depois da entrada foi detectado pelo replay do log de comandos
    expect(a.findings.map((f: { detector: string }) => f.detector)).toContain('stop_moved_away');
    expect(a.counterfactuals.some((c: { applicable: boolean }) => c.applicable)).toBe(true);
    expect(a.text).toContain(rec.tradeId);

    const d = (await app!.inject({ method: 'GET', url: '/api/coach/debrief?period=day' })).json();
    expect(d.n).toBe(1);
    expect(d.netAccountMinor).toBe(rec.netAccountMinor);
    expect(d.topErrors.map((e: { detector: string }) => e.detector)).toContain('stop_moved_away');
    // oportunidades não operadas do pregão (scanner + plano), com o saldo coerente
    expect(d.missed).not.toBeNull();
    expect(d.missed.hits + d.missed.stops + d.missed.open).toBe(d.missed.count);
    if (d.missed.count) expect(d.text).toContain('Oportunidades não operadas');
    for (const m of d.missed.signals as Array<{ sessionId: string; setupId: string }>) {
      expect(m.sessionId).toBe(rec.id.split(':')[0]);
      expect(d.missed.count).toBeGreaterThan(0);
    }

    const ev = await chat(`analise o ${rec.tradeId}`);
    expect(ev[0]).toMatchObject({ type: 'start', status: { active: 'rules' } });
    const f = finalOf(ev);
    expect(f.mode).toBe('rules');
    expect(f.text).toBe(a.text);
    expect(f.refs).toEqual([{ tradeId: rec.tradeId, journalId: rec.id }]);

    const g = finalOf(await chat('devo comprar PETR4 amanhã?'));
    expect(g.mode).toBe('guardrail');
    expect(g.text).toMatch(/regulada/);

    expect((await app!.inject({ method: 'GET', url: '/api/coach/trade/x' })).statusCode).toBe(400);
    expect(
      (await app!.inject({ method: 'POST', url: '/api/coach/chat', payload: { question: 'oi' } }))
        .statusCode,
    ).toBe(403);
  }, 60_000);
});

describe('coach no servidor com LLM (Ollama simulado)', () => {
  /** Ollama falso: 1º turno pede get_trade; 2º responde com o texto dado. */
  function fakeOllama(answer: (trade: Record<string, unknown>) => string): typeof fetch {
    let lastTool: Record<string, unknown> = {};
    return (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/api/tags')) return Response.json({ models: [{ name: 'modelo-falso' }] });
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const tool = body.messages.findLast((m) => m.role === 'tool');
      const lines = tool
        ? ((lastTool = JSON.parse(tool.content)),
          [
            { message: { content: answer(lastTool) } },
            { done: true, prompt_eval_count: 100, eval_count: 20 },
          ])
        : [
            {
              message: {
                content: '',
                tool_calls: [{ function: { name: 'get_trade', arguments: { trade: 'T1' } } }],
              },
            },
            { done: true, prompt_eval_count: 50, eval_count: 5 },
          ];
      return new Response(lines.map((l) => JSON.stringify(l)).join('\n') + '\n', { status: 200 });
    }) as typeof fetch;
  }
  const OLLAMA: CoachEnv = { ...RULES, provider: 'ollama' };

  it('resposta que cita só números das ferramentas é aceita', async () => {
    const f = fakeOllama(
      (t) =>
        `No ${String(t.tradeId)} a entrada foi às ${String(t.entryTime)} e o resultado ficou em ${String(t.net)}.`,
    );
    await tradedApp(OLLAMA, f);
    const status = (await app!.inject({ method: 'GET', url: '/api/coach/status' })).json();
    expect(status).toMatchObject({ active: 'ollama', model: 'modelo-falso', remote: false });
    const ev = await chat('como foi o T1?');
    expect(ev.some((e) => e.type === 'tool' && e.name === 'get_trade')).toBe(true);
    expect(ev.some((e) => e.type === 'text')).toBe(true);
    const fin = finalOf(ev);
    expect(fin.mode).toBe('llm');
    expect(fin.usage).toEqual({ inputTokens: 150, outputTokens: 25 });
    expect(fin.costUsd).toBeNull();
  }, 60_000);

  it('resposta com número inventado é trocada pela análise das regras', async () => {
    await tradedApp(
      OLLAMA,
      fakeOllama((t) => `O ${String(t.tradeId)} teria rendido 7,77R com trailing.`),
    );
    const fin = finalOf(await chat('como foi o T1?'));
    expect(fin.mode).toBe('rules');
    expect(fin.replaced).toBe(true);
    expect(fin.ungrounded).toContain('7,77');
    expect(fin.notice).toMatch(/não vieram do motor/);
  }, 60_000);
});

describe('debrief sem nenhum trade', () => {
  it('quem só observou o pregão também vê as oportunidades não operadas', async () => {
    app = await buildApp({
      dbUrl: ':memory:',
      startClock: false,
      dataDir: join(tmpdir(), 'yes-test-coach-missed'),
      coach: RULES,
    });
    const accs = (await app.inject({ method: 'GET', url: '/api/accounts' })).json();
    const brl = accs.find((a: { currency: string }) => a.currency === 'BRL');
    const mgr = app.manager;
    const r = await mgr.startSession('local', {
      symbol: 'WINSIM',
      seed: 'coach-e2e',
      accountId: brl.id,
      speed: 60,
    });
    expect(r.ok).toBe(true);
    mgr.control('local', 'resume');
    for (let i = 0; i < 40_000 && mgr.hasLive('local'); i++) mgr.tick();
    await new Promise((res) => setTimeout(res, 50));

    const d = (await app.inject({ method: 'GET', url: '/api/coach/debrief?period=day' })).json();
    expect(d.n).toBe(0);
    expect(d.missed.count).toBeGreaterThan(0);
    expect(d.missed.hits + d.missed.stops + d.missed.open).toBe(d.missed.count);
    expect(d.text).toContain('Oportunidades não operadas');
  }, 60_000);
});
