import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SAAS_URL } from '../playwright.config';

/** Modo SaaS (Postgres embutido + Stripe falso): do cadastro com aceites à exclusão da conta. */
test.use({ baseURL: SAAS_URL });

const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
/** Último link recebido pelo SMTP falso para o endereço (confirmar ou redefinir). */
async function mailLink(to: string, path: 'verificar' | 'redefinir'): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(async () => {
      const msgs = (await (await fetch('http://127.0.0.1:4326/messages')).json()) as Array<{
        to: string[];
        raw: string;
      }>;
      const m = msgs.reverse().find((x) => x.to.includes(to) && x.raw.includes(`#/${path}?`));
      link = m?.raw.match(new RegExp(`https?://\\S+#/${path}\\?token=[A-Za-z0-9_-]+`))?.[0];
      return link;
    })
    .toBeTruthy();
  return link!;
}

async function audit(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(wcag).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test('textos legais abrem sem login, com o controlador configurado', async ({ page }) => {
  for (const [hash, title] of [
    ['termos', 'Termos de uso'],
    ['privacidade', 'Política de privacidade'],
    ['risco', 'Aviso de risco'],
  ] as const) {
    await page.goto(`/#/${hash}`);
    await expect(page.getByRole('heading', { name: title, level: 2 })).toBeVisible();
    if (hash !== 'risco') await expect(page.getByText('Empresa de Teste E2E Ltda.')).toBeVisible();
    expect(await audit(page)).toEqual([]);
  }
});

test('SaaS: aceites, e-mail, plano Pro, coach com IA, checklist sem emoção, portal, senha e exclusão', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Criar conta' }).click();
  expect(await audit(page)).toEqual([]);
  await page.getByLabel('Nome').fill('Aluna SaaS');
  await page.getByLabel('E-mail').fill('aluna@e2e.test');
  await page.getByLabel('Usuário').fill('alunasaas');
  await page.getByLabel(/^Senha/).fill('senha-forte-123');
  // sem os aceites obrigatórios o navegador não envia o formulário
  await page.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  await page.getByRole('checkbox', { name: /Tenho 18 anos/ }).check();
  await page.getByRole('checkbox', { name: /Li a Política de privacidade/ }).check();
  await page.getByRole('checkbox', { name: /Li o Aviso de risco/ }).check();
  // registro emocional (opcional) fica desmarcado
  await page.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();
  const dlg = page.getByRole('dialog', { name: /qual é o seu nível/ });
  await dlg.getByRole('button', { name: 'Pular a introdução' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // e-mail ainda não confirmado: a assinatura espera; o link chega pelo SMTP
  await page.goto('/#/conta');
  await expect(page.getByText('(não confirmado)')).toBeVisible();
  const plan = page.getByRole('region', { name: 'Plano' });
  await plan.getByRole('button', { name: /Assinar o Pro/ }).click();
  await expect(plan.getByRole('alert')).toContainText('Confirme o seu e-mail');
  await page.goto(await mailLink('aluna@e2e.test', 'verificar'));
  await expect(page.getByText('E-mail confirmado. Obrigado!')).toBeVisible();
  expect(await audit(page)).toEqual([]);

  // plano Pro pelo Checkout (Stripe falso) e confirmação pelo webhook assinado
  await page.goto('/#/conta');
  await expect(page.getByText('(confirmado)')).toBeVisible();
  await expect(plan.getByText('Gratuito')).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await plan.getByRole('button', { name: /Assinar o Pro \(R\$\s?49,90 por mês\)/ }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento de teste' })).toBeVisible();
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page.getByRole('region', { name: 'Plano' }).getByText(/Renova em/)).toBeVisible();

  // Pro sem consentimento: coach pelas regras; com consentimento: o LLM configurado
  const status = () =>
    page.evaluate(
      async () => (await (await fetch('/api/coach/status')).json()) as { active: string },
    );
  expect((await status()).active).toBe('rules');
  const llm = page.getByRole('checkbox', { name: /Coach com IA externa/ });
  await llm.click(); // o estado vem do servidor depois de gravar o consentimento
  await expect(llm).toBeChecked();
  await expect(page.getByText('Consentimento registrado.')).toBeVisible();
  expect((await status()).active).toBe('ollama');

  // checklist sem a pergunta do estado emocional (não consentido)
  await page.goto('/#/operar');
  await page.getByRole('button', { name: '60x' }).click();
  await page.getByRole('button', { name: 'Abrir pregão' }).click();
  await page.waitForTimeout(6_000);
  await page.getByRole('button', { name: 'Pausar' }).click();
  await page.getByRole('button', { name: '1 ATR' }).click();
  await page.getByLabel('Quantidade (contratos)').fill('1');
  await page.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
  const ck = page.getByRole('dialog', { name: 'Checklist pré-trade' });
  await expect(ck.getByLabel('Motivo da entrada')).toBeVisible();
  await expect(ck.getByText('Como você está agora?')).toHaveCount(0);
  await ck.getByLabel('Setup do playbook').selectOption({ index: 1 });
  await ck.getByLabel('Motivo da entrada').fill('Teste no SaaS');
  await ck.getByRole('radio', { name: '3', exact: true }).check({ force: true });
  await ck.getByRole('button', { name: /Enviar (ordem|mesmo fora do plano)/ }).click();
  await expect(ck).toBeHidden();
  await page.getByRole('button', { name: 'Zerar posição' }).click();
  await expect(page.getByText('Sem posição aberta.')).toBeVisible();

  // portal do cliente: cancelar mantém o acesso até o fim do período
  await page.goto('/#/conta');
  await page.getByRole('button', { name: 'Gerenciar assinatura' }).click();
  await page.getByRole('button', { name: 'Cancelar assinatura' }).click();
  await expect(page.getByText(/Cancelado: o acesso vai até/)).toBeVisible();

  // esqueci a senha: link por e-mail, senha nova, sessão encerrada
  await page.getByRole('button', { name: 'Sair' }).click();
  await page.getByRole('link', { name: 'Esqueci a senha' }).click();
  await page.getByLabel('E-mail da conta').fill('aluna@e2e.test');
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await expect(page.getByText(/Se houver uma conta com esse e-mail/)).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await page.goto(await mailLink('aluna@e2e.test', 'redefinir'));
  await page.getByLabel(/Nova senha/).fill('senha-nova-456');
  await page.getByRole('button', { name: 'Salvar a nova senha' }).click();
  await expect(page.getByText(/Senha alterada/)).toBeVisible();
  await page.goto('/#/conta');
  await page.getByLabel('Usuário').fill('alunasaas');
  await page.getByLabel(/^Senha/).fill('senha-nova-456');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();

  // exclusão da conta (LGPD/RGPD): volta à tela de entrada e o login deixa de existir
  await page.getByLabel('Digite EXCLUIR para confirmar').fill('EXCLUIR');
  await page.getByLabel('Sua senha').fill('senha-nova-456');
  await page.getByRole('button', { name: 'Excluir minha conta e meus dados' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('Usuário').fill('alunasaas');
  await page.getByLabel(/^Senha/).fill('senha-nova-456');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('inválidos');
});
