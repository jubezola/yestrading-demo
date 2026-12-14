import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SimSession } from '@yestrading/engine';
import type { ServerMessage } from '@yestrading/shared';
import { buildApp } from './app';
import type { CoachEnv } from './coach/service';
import { syncCodeFor } from './training/service';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const CHECKLIST = {
  setupId: 'orb',
  reason: 'rompimento da faixa de abertura',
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

async function setup(now?: () => number) {
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-training'),
    coach: RULES,
    ...(now ? { now } : {}),
  });
  const accs = (await app.inject({ method: 'GET', url: '/api/accounts' })).json();
  const brl = accs.find((a: { currency: string }) => a.currency === 'BRL') as { id: string };
  const got: ServerMessage[] = [];
  app.manager.subscribe('local', (m) => got.push(m));
  return { brl, got };
}
const sim = () =>
  (app!.manager as unknown as { live: Map<string, { sim: SimSession }> }).live.get('local')!.sim;
const api = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => {
  // como o cliente web: mutação sempre com corpo JSON (vazio = {})
  const res = await app!.inject({
    method,
    url,
    headers: H,
    payload: payload ?? (method === 'GET' ? undefined : {}),
  });
  return { status: res.statusCode, body: res.json() };
};

describe('pregão em modo Treino e Prova', () => {
  it('Treino emite setups do scanner; Prova não', async () => {
    const { brl, got } = await setup();
    const mgr = app!.manager;
    await mgr.startSession('local', {
      symbol: 'WINSIM',
      seed: 'scanner-e2e',
      accountId: brl.id,
      speed: 60,
      mode: 'treino',
      scenario: 'trend_up',
    });
    const snap = got.find((m) => m.type === 'session.snapshot');
    expect(snap).toMatchObject({ meta: { mode: 'treino', scenario: 'trend_up' } });
    for (let i = 0; i < 3000; i++) mgr.tick(); // ~2,5 h de pregão a 60x
    const setups = got
      .flatMap((m) => (m.type === 'session.update' ? m.events : []))
      .filter((e) => e.kind === 'setup');
    expect(setups.length).toBeGreaterThan(0);
    expect(setups[0]!.signal).toBeDefined();
    expect(setups[0]!.text).toMatch(/gatilho/);

    got.length = 0;
    await mgr.startSession('local', {
      symbol: 'WINSIM',
      seed: 'scanner-e2e',
      accountId: brl.id,
      speed: 60,
      mode: 'prova',
      scenario: 'trend_up',
    });
    for (let i = 0; i < 3000; i++) mgr.tick();
    const prova = got
      .flatMap((m) => (m.type === 'session.update' ? m.events : []))
      .filter((e) => e.kind === 'setup');
    expect(prova).toHaveLength(0);
    expect(got.find((m) => m.type === 'session.snapshot')).toMatchObject({
      meta: { mode: 'prova' },
      signals: [],
    });
  }, 60_000);
});

describe('bem-estar no pregão', () => {
  it('aumentar o tamanho depois de 2 perdas seguidas bloqueia a entrada e impõe pausa', async () => {
    let t = Date.UTC(2026, 11, 4, 15, 0); // 15h em Lisboa: fora da madrugada
    const { brl, got } = await setup(() => t);
    const mgr = app!.manager;
    await mgr.startSession('local', {
      symbol: 'WINSIM',
      seed: 'bem-estar',
      accountId: brl.id,
      speed: 60,
    });
    for (let i = 0; i < 200; i++) mgr.tick();
    const buyFlat = (qty: number, id: string) => {
      const r = mgr.command('local', {
        type: 'order.place',
        requestId: id,
        checklist: CHECKLIST,
        order: { kind: 'single', side: 'buy', type: 'market', qty, tif: 'day' },
      });
      if (r.type === 'command.result' && r.ok) {
        // zera no mesmo passo: perde o spread e os custos, sem depender do preço
        mgr.command('local', { type: 'position.flatten', requestId: `${id}-f` });
        mgr.tick();
      }
      return r;
    };
    expect(buyFlat(1, 'a')).toMatchObject({ ok: true });
    expect(buyFlat(1, 'b')).toMatchObject({ ok: true });
    expect(sim().trades.filter((x) => x.netAccountMinor < 0)).toHaveLength(2);

    const blocked = buyFlat(3, 'c');
    expect(blocked).toMatchObject({ ok: false, reason: 'wellbeing_pause' });
    expect(blocked.type === 'command.result' && blocked.message).toMatch(
      /Pausa obrigatória de 15 min/,
    );
    expect(blocked.type === 'command.result' && blocked.message).not.toMatch(/ICAD/);
    const wb = got
      .flatMap((m) => (m.type === 'session.update' ? m.events : []))
      .find((e) => e.kind === 'wellbeing');
    expect(wb?.text).toMatch(/ICAD/);
    expect(
      got
        .flatMap((m) => (m.type === 'session.update' ? m.events : []))
        .some((e) => e.kind === 'wellbeing'),
    ).toBe(true);
    // a pausa vale para qualquer entrada até acabar
    expect(buyFlat(1, 'd')).toMatchObject({ ok: false, reason: 'wellbeing_pause' });
    const status = (await api('GET', '/api/readiness')).body;
    expect(status.wellbeing.pauseUntil).toBe(t + 15 * 60_000);
    t += 16 * 60_000;
    mgr.tick();
    expect(buyFlat(1, 'e')).toMatchObject({ ok: true });
  }, 60_000);
});

describe('treino: REST', () => {
  it('onboarding, drills, desafio, currículo, flashcards e prontidão', async () => {
    const { brl } = await setup();

    let o = (await api('GET', '/api/training')).body;
    expect(o.onboarding).toEqual({ done: false, level: null, at: null });
    expect(o.levelQuiz).toHaveLength(6);
    expect(o.levelQuiz[0].answer).toBeUndefined(); // a resposta não vai para o cliente

    const g = (await api('POST', '/api/training/onboarding', { answers: [1, 1, 1, 0, 0, 0] })).body;
    expect(g).toMatchObject({ correct: 3, level: 'intermediário' });
    expect(g.plan.riskPerTradePct).toBe(0.0075);
    expect((await api('PUT' as 'POST', '/api/plan', g.plan)).status).toBe(200);
    await api('POST', '/api/training/onboarding/complete');
    o = (await api('GET', '/api/training')).body;
    expect(o.onboarding).toMatchObject({ done: true, level: 'intermediário' });
    expect((await api('GET', '/api/plan')).body.name).toBe('Plano inicial (intermediário)');

    expect((await api('POST', '/api/training/drills/stop_20')).status).toBe(200);
    expect((await api('POST', '/api/training/drills/xyz')).status).toBe(404);
    o = (await api('GET', '/api/training')).body;
    const drill = o.drills.find((d: { id: string }) => d.id === 'stop_20');
    expect(drill).toMatchObject({
      active: true,
      progress: { done: 0, target: 20, completed: false },
    });

    expect((await api('POST', '/api/training/challenge', { accountId: brl.id })).status).toBe(200);
    o = (await api('GET', '/api/training')).body;
    expect(o.challenge.result).toMatchObject({ status: 'em andamento', trades: 0 });
    expect(o.challenge.config.startBalanceMinor).toBe(20_000_00);
    expect(o.propReality).toMatch(/16,8%/);
    expect(o.achievements.length).toBeGreaterThan(0);

    const cur = (await api('GET', '/api/curriculum')).body;
    expect(cur).toHaveLength(6);
    expect(cur[0].quiz[0].answer).toBeUndefined();
    const quiz = (await api('POST', '/api/curriculum/risco/quiz', { answers: [1, 0, 0, 0] })).body;
    expect(quiz).toMatchObject({ correct: 2, total: 4, passed: false, newCards: 2 });
    expect((await api('POST', '/api/curriculum/nada/quiz', { answers: [] })).status).toBe(404);

    const cards = (await api('GET', '/api/flashcards')).body;
    expect(cards.total).toBe(2);
    expect(cards.due).toHaveLength(2);
    expect(
      (await api('POST', `/api/flashcards/${cards.due[0].id}/review`, { grade: 5 })).status,
    ).toBe(200);
    expect((await api('GET', '/api/flashcards')).body.due).toHaveLength(1);

    const r = (await api('GET', '/api/readiness')).body;
    expect(r.readiness.light).toBe('vermelho');
    expect(r.help).toMatch(/CAPS/);
  });

  it('desafio sincronizado: resumo próprio pelo código do dia e importação por processo', async () => {
    const { brl } = await setup();
    const mgr = app!.manager;
    const code = syncCodeFor(Date.now());
    await mgr.startSession('local', { symbol: 'WINSIM', seed: code, accountId: brl.id, speed: 60 });
    for (let i = 0; i < 400; i++) mgr.tick();
    const s = sim();
    const last = s.last * s.spec.tickSize;
    mgr.command('local', {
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
    mgr.control('local', 'end');
    await new Promise((r) => setTimeout(r, 150));

    const sync = (await api('GET', '/api/sync')).body;
    expect(sync.code).toBe(code);
    expect(sync.mine).toMatchObject({ v: 1, code, name: 'Você', trades: 1 });
    expect(sync.mine.score).toBeGreaterThan(0);

    const other = { ...sync.mine, name: 'Ana', score: 100, at: 1 };
    expect((await api('POST', '/api/sync/import', other)).status).toBe(200);
    expect(
      (await api('POST', '/api/sync/import', { ...other, code: 'desafio-2020-01-01' })).status,
    ).toBe(409);
    expect((await api('POST', '/api/sync/import', { nada: 1 })).status).toBe(400);
    const ranking = (await api('GET', '/api/sync')).body.ranking;
    expect(ranking.map((x: { name: string }) => x.name)).toEqual(['Ana', 'Você']);

    // flashcards a partir dos erros do próprio diário
    const created = (await api('POST', '/api/flashcards/sync')).body.created;
    expect(created).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
