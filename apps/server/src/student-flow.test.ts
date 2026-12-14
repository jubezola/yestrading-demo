import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SimSession } from '@yestrading/engine';
import { LEVEL_QUIZ } from '@yestrading/coach';
import type { ServerMessage } from '@yestrading/shared';
import { buildApp } from './app';
import type { CoachEnv } from './coach/service';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const H = { 'x-yes-client': '1', 'content-type': 'application/json' };
const RULES: CoachEnv = {
  provider: 'rules',
  model: null,
  ollamaUrl: 'http://127.0.0.1:1',
  openaiUrl: 'http://127.0.0.1:1/v1',
  openaiKey: null,
  anthropicKey: null,
};
const api = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
  const res = await app!.inject({
    method,
    url,
    headers: H,
    payload: payload ?? (method === 'GET' ? undefined : {}),
  });
  return { status: res.statusCode, body: res.json() };
};

/**
 * Aceite da Fase 4: fluxo completo do aluno, do onboarding ao semáforo, pela mesma API que a
 * interface usa (REST + mensagens do pregão), com o mercado e a corretora reais do motor.
 */
describe('aceite da Fase 4: fluxo do aluno', () => {
  it('onboarding → plano → treino com scanner → trade → diário e coach → drill → quiz e flashcards → semáforo', async () => {
    app = await buildApp({
      dbUrl: ':memory:',
      startClock: false,
      dataDir: join(tmpdir(), 'yes-test-flow'),
      coach: RULES,
    });
    const got: ServerMessage[] = [];
    app.manager.subscribe('local', (m) => got.push(m));

    // 1. onboarding: quiz de nível (tudo certo) → plano inicial proposto → salvo → concluído
    const onb = (
      await api('POST', '/api/training/onboarding', { answers: LEVEL_QUIZ.map((q) => q.answer) })
    ).body;
    expect(onb).toMatchObject({ correct: 6, level: 'avançado' });
    expect((await api('PUT', '/api/plan', onb.plan)).status).toBe(200);
    await api('POST', '/api/training/onboarding/complete');
    expect((await api('GET', '/api/training')).body.onboarding.done).toBe(true);

    // 2. drill iniciado antes do pregão
    await api('POST', '/api/training/drills/stop_20');

    // 3. pregão em modo Treino, cenário de tendência: o scanner avisa os setups
    const accs = (await api('GET', '/api/accounts')).body as Array<{
      id: string;
      currency: string;
    }>;
    const brl = accs.find((a) => a.currency === 'BRL')!;
    const mgr = app.manager;
    expect(
      await mgr.startSession('local', {
        symbol: 'WINSIM',
        seed: 'fluxo-aluno',
        accountId: brl.id,
        speed: 60,
        mode: 'treino',
        scenario: 'trend_up',
      }),
    ).toEqual({ ok: true });
    for (let i = 0; i < 1500; i++) mgr.tick(); // ~75 min de pregão
    const setups = got
      .flatMap((m) => (m.type === 'session.update' ? m.events : []))
      .filter((e) => e.kind === 'setup');
    expect(setups.length).toBeGreaterThan(0);

    // 4. trade com checklist e bracket, até o fim do pregão
    const sim = (mgr as unknown as { live: Map<string, { sim: SimSession }> }).live.get(
      'local',
    )!.sim;
    const last = sim.last * sim.spec.tickSize;
    const placed = mgr.command('local', {
      type: 'order.place',
      requestId: 'r1',
      checklist: {
        setupId: 'pullback',
        reason: 'recuo na EMA após impulso',
        confidence: 4,
        emotion: 'calm',
      },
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
    for (let i = 0; i < 40_000 && mgr.hasLive('local'); i++) mgr.tick();
    await new Promise((r) => setTimeout(r, 150));

    // 5. diário com o trade e análise do coach (números do motor)
    const journal = (await api('GET', '/api/journal')).body as Array<{
      id: string;
      tradeId: string;
    }>;
    expect(journal).toHaveLength(1);
    const analysis = (await api('GET', `/api/coach/trade/${journal[0]!.id}`)).body;
    expect(analysis.tradeId).toBe(journal[0]!.tradeId);
    expect(analysis.entryContext).not.toBeNull();

    // 6. drill e conquistas avançam com o trade (stop na entrada, mantido)
    const training = (await api('GET', '/api/training')).body;
    const drill = training.drills.find((d: { id: string }) => d.id === 'stop_20');
    expect(drill.progress).toMatchObject({ done: 1, target: 20 });
    expect(
      training.achievements.find((a: { id: string }) => a.id === 'checklist_first').earned,
    ).toBe(true);
    expect(training.process.overall.n).toBe(1);

    // 7. currículo: quiz com um erro → flashcard → revisão
    const quiz = (await api('POST', '/api/curriculum/ordens/quiz', { answers: [1, 1, 1, 0] })).body;
    expect(quiz).toMatchObject({ correct: 3, passed: true, newCards: 1 });
    const cards = (await api('GET', '/api/flashcards')).body;
    expect(
      (await api('POST', `/api/flashcards/${cards.due[0].id}/review`, { grade: 4 })).status,
    ).toBe(200);

    // 8. semáforo: vermelho com 1 trade, sem prometer nada, com critérios e orientação
    const r = (await api('GET', `/api/readiness?accountId=${brl.id}`)).body;
    expect(r.readiness.light).toBe('vermelho');
    expect(r.readiness.criteria.find((c: { id: string }) => c.id === 'sample').value).toBe(
      '1 trades',
    );
    expect(r.readiness.guidance.join(' ')).toMatch(/0,5% por trade/);
    expect(r.help).toMatch(/ICAD/);
  }, 120_000);
});
