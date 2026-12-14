import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Aceite da Fase 5 (E2E, PROMPT §13): onboarding → bracket → execução → diário → análise do
 * coach (LLM mockado) → analytics → bloqueio por perda diária. Um só fluxo, como um aluno.
 */
test.describe.configure({ mode: 'serial' });

const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
async function axe(page: Page, include?: string) {
  const b = new AxeBuilder({ page }).withTags(wcag);
  const r = await (include ? b.include(include) : b).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

/** Preenche e envia o checklist pré-trade (modo disciplina). */
async function checklist(page: Page) {
  const dlg = page.getByRole('dialog', { name: 'Checklist pré-trade' });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('Setup do playbook').selectOption('pullback');
  await dlg.getByLabel('Motivo da entrada').fill('Recuo raso na EMA depois do impulso');
  await dlg.getByRole('radio', { name: '3', exact: true }).check({ force: true });
  await dlg.getByRole('radio', { name: 'Calmo' }).check({ force: true });
  await dlg.getByRole('button', { name: /Enviar (ordem|mesmo fora do plano)/ }).click();
  await expect(dlg).toBeHidden();
}

test('fluxo do aluno: do onboarding ao bloqueio por perda diária', async ({ page }) => {
  await page.goto('/');

  // 1. onboarding: quiz de nível (o diálogo passa na auditoria de acessibilidade)
  const onb = page.getByRole('dialog', { name: /qual é o seu nível/ });
  await expect(onb).toBeVisible();
  expect(await axe(page, 'dialog[open]')).toEqual([]);
  const answers = [
    '+2,5R',
    'Vira uma ordem a mercado',
    '33%',
    '3',
    'Ainda nada: a amostra é pequena demais',
    'Pausar e refazer o checklist antes de nova entrada',
  ];
  for (const a of answers) await onb.getByRole('radio', { name: a, exact: true }).check();
  await onb.getByRole('button', { name: 'Ver meu resultado' }).click();
  await expect(page.getByText('Você acertou')).toBeVisible();
  await expect(page.getByText(/nível avançado/)).toBeVisible();
  await page.getByRole('button', { name: 'Usar este plano' }).click();
  await page.getByRole('button', { name: 'Começar' }).click();
  // o diálogo só fecha quando o servidor confirma; no último passo ele já não tem o título do
  // quiz, então a espera é por nenhum diálogo aberto (com o modal na frente, o preenchimento do
  // Plano se perdia e o Salvar enviava o plano antigo: era a falha intermitente da Fase 5)
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // 2. plano: perda diária pequena (0,1%) e sem pausa por perdas, para o bloqueio aparecer rápido
  await page.goto('/#/plano');
  const daily = page.locator('label', { hasText: /^Perda diária máxima%$/ }).locator('input');
  const pause = page.locator('label', { hasText: /^Pausa após perdas seguidas/ }).locator('input');
  await daily.fill('0,1');
  await pause.fill('');
  await expect(daily).toHaveValue('0,1');
  await expect(pause).toHaveValue('');
  await page.getByRole('button', { name: 'Salvar plano' }).first().click();
  await expect(page.getByText('Plano salvo')).toBeVisible();
  const saved = (await (await page.request.get('/api/plan')).json()) as {
    maxDailyLossPct: number | null;
    pauseAfterConsecutiveLosses: number | null;
  };
  expect(saved).toMatchObject({ maxDailyLossPct: 0.001, pauseAfterConsecutiveLosses: null });

  // 3. pregão a 60x até ter ATR; depois pausa
  await page.goto('/#/operar');
  await page.getByRole('button', { name: '60x' }).click();
  await page.getByRole('button', { name: 'Abrir pregão' }).click();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();
  await page.waitForTimeout(8_000);
  await page.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByRole('button', { name: 'Continuar' })).toBeVisible();

  // 4. bracket pela boleta (stop 1 ATR, alvo 2R) e execução
  await page.getByRole('button', { name: '1 ATR' }).click();
  await page.getByRole('button', { name: '2R' }).click();
  await page.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
  await checklist(page);
  await expect(page.getByText('Ordens ativas (2)')).toBeVisible(); // stop e alvo do bracket
  await expect(page.getByRole('button', { name: 'Zerar posição' })).toBeVisible();
  await page.getByRole('button', { name: 'Zerar posição' }).click();
  await expect(page.getByText('Sem posição aberta.')).toBeVisible();

  // 5. bloqueio por perda diária: novas entradas até o limite de 0,1% (R$ 20)
  const panel = page.getByRole('region', { name: /Conta BRL/ });
  for (let i = 0; i < 4 && !(await panel.getByText(/Bloqueada: perda diária/).isVisible()); i++) {
    await page.getByLabel('Quantidade (contratos)').fill('20');
    await page.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
    await checklist(page);
    await expect(page.getByRole('button', { name: 'Zerar posição' })).toBeVisible();
    await page.getByRole('button', { name: 'Zerar posição' }).click();
    await expect(page.getByText('Sem posição aberta.')).toBeVisible();
  }
  await expect(panel.getByText('Bloqueada: perda diária')).toBeVisible();
  await page.getByLabel('Quantidade (contratos)').fill('1');
  await page.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
  await checklist(page);
  await expect(page.getByText(/Limite de perda atingido/).first()).toBeVisible();

  // 6. diário: o trade com a análise do coach
  await page.goto('/#/diario');
  await page.getByRole('button', { name: /T1$/ }).click();
  await expect(page.getByRole('heading', { name: 'Análise do coach' })).toBeVisible();

  // 7. coach com LLM (Ollama falso): a resposta cita só números das ferramentas
  await page.goto('/#/coach');
  await expect(page.getByText('Ollama (local)')).toBeVisible();
  await page.getByLabel('Pergunta ao coach').fill('como foi o T1?');
  await page.getByRole('button', { name: 'Perguntar' }).click();
  await expect(
    page.getByText(/No T1, a entrada foi às \d\d:\d\d e o resultado ficou em/),
  ).toBeVisible();
  await expect(page.getByText('Fonte: LLM, números conferidos')).toBeVisible();

  // 8. analytics
  await page.goto('/#/metricas');
  await expect(page.getByRole('heading', { name: 'Métricas', level: 2 })).toBeVisible();
  await expect(page.getByText('Expectativa').first()).toBeVisible();
});
