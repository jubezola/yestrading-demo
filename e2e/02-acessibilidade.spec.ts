import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { LOGIN_URL } from '../playwright.config';

/**
 * Auditoria de acessibilidade (WCAG 2.1 A e AA, axe-core) em todas as páginas, nos dois temas,
 * depois do fluxo do aluno (há pregão, diário e métricas com dados).
 */
const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
async function audit(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(wcag).analyze();
  return r.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes
        .slice(0, 5)
        .map((n) => n.target.join(' '))
        .join(' | ')}`,
  );
}

const ROUTES = [
  'operar',
  'diario',
  'metricas',
  'plano',
  'coach',
  'treino',
  'aprender',
  'prontidao',
  'impostos',
  'conta',
];

for (const theme of ['dark', 'light'] as const) {
  test(`páginas sem violações WCAG AA (tema ${theme === 'dark' ? 'escuro' : 'claro'})`, async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: theme === 'dark' ? 'Escuro' : 'Claro' }).click();
    const found: Record<string, string[]> = {};
    for (const r of ROUTES) {
      await page.goto(`/#/${r}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(400);
      if (r === 'diario') await page.getByRole('button', { name: /T1$/ }).click();
      const v = await audit(page);
      if (v.length) found[r] = v;
    }
    expect(found).toEqual({});
  });
}

test('tela de entrada do modo com login sem violações WCAG AA', async ({ page }) => {
  await page.goto(LOGIN_URL);
  await expect(page.getByRole('heading', { name: /Entrar|Criar conta/ })).toBeVisible();
  expect(await audit(page)).toEqual([]);
});

test('pt-PT: vocabulário e formatos de Portugal', async ({ page }) => {
  await page.goto('/#/operar');
  await page.getByRole('combobox', { name: 'Idioma' }).selectOption('pt-PT');
  await page.waitForLoadState('load');
  await expect(page.getByRole('button', { name: 'Definições' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT');
  await page.getByRole('combobox', { name: 'Idioma' }).selectOption('pt-BR');
  await expect(page.getByRole('button', { name: 'Configurações' })).toBeVisible();
});
