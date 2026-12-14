import { expect, test, type Page } from '@playwright/test';
import { LOGIN_URL } from '../playwright.config';

/** CSV no formato do Profit: 1 dia, barras de 1 min das 09:00 às 10:29, mais recente primeiro. */
function profitCsv(date: string): string {
  const fmt = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  const rows: string[] = [];
  for (let m = 0; m < 90; m++) {
    const o = 130_000 + (m % 12) * 25;
    const hh = String(9 + Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    rows.push(
      `WINZ26;${date};${hh}:${mm}:00;${fmt(o)};${fmt(o + 60)};${fmt(o - 40)};${fmt(o + 25)};${fmt(900_000)};300`,
    );
  }
  return (
    'Ativo;Data;Hora;Abertura;Máximo;Mínimo;Fechamento;Volume;Quantidade\n' +
    rows.reverse().join('\n')
  );
}

/** Conta nova: o onboarding abre logo depois de entrar; este teste não precisa dele. */
async function skipOnboarding(page: Page) {
  const dlg = page.getByRole('dialog', { name: /qual é o seu nível/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Pular a introdução' }).click();
  await expect(dlg).toBeHidden();
}

async function checklist(page: Page) {
  const dlg = page.getByRole('dialog', { name: 'Checklist pré-trade' });
  await dlg.getByLabel('Setup do playbook').selectOption({ index: 1 });
  await dlg.getByLabel('Motivo da entrada').fill('Teste no replay');
  await dlg.getByRole('radio', { name: '3', exact: true }).check({ force: true });
  await dlg.getByRole('radio', { name: 'Calmo' }).check({ force: true });
  await dlg.getByRole('button', { name: /Enviar (ordem|mesmo fora do plano)/ }).click();
  await expect(dlg).toBeHidden();
}

test('replay: importa CSV do Profit, abre o dia e avança barra a barra', async ({ page }) => {
  // independente da ordem: onboarding marcado como feito (banco novo quando roda sozinho)
  await page.request.post('/api/training/onboarding/complete', {
    headers: { 'x-yes-client': '1', 'content-type': 'application/json' },
    data: {},
  });
  await page.goto('/#/operar');
  // o pregão do fluxo do aluno ficou aberto: espera a tela carregar e encerra
  const end = page.getByRole('button', { name: 'Encerrar pregão' });
  const open = page.getByRole('button', { name: 'Abrir pregão' });
  await expect(end.or(open)).toBeVisible();
  if (await end.isVisible()) {
    await end.click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByRole('button', { name: 'Abrir outro pregão' }).click();
  }

  await page.getByRole('button', { name: 'Replay de dados reais (CSV)' }).click();
  await page.locator('input[type=file][accept*=".csv"]').setInputFiles({
    name: 'win-27-11.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(profitCsv('27/11/2026'), 'utf-8'),
  });
  await expect(page.getByText(/90 barras importadas \(Profit\)/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Dia', exact: true })).toHaveValue('2026-11-27');
  await expect(page.getByText(/acabam antes do fechamento/)).toBeHidden(); // aviso só aparece na sessão

  await page.getByRole('button', { name: 'Abrir pregão' }).click();
  await expect(page.getByText(/Replay win-27-11 \(2026-11-27\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Pausar' }).click();
  const clock = page.locator('text=/^\\d\\d:\\d\\d:\\d\\d$/').first();
  await page.getByRole('button', { name: 'Próxima barra' }).click();
  await page.getByRole('button', { name: 'Próxima barra' }).click();
  await expect(clock).toHaveText(/^09:0[12]:/);

  await page.getByLabel('Quantidade (contratos)').fill('1');
  // nas primeiras barras ainda não há ATR(14): os atalhos de stop ficam desabilitados
  await expect(page.getByRole('button', { name: '1 ATR' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Stop' }).fill('129700');
  await page.getByRole('textbox', { name: 'Alvo' }).fill('130700');
  await page.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
  await checklist(page);
  await expect(page.getByText(/Ordens ativas \(\d\)/)).toBeVisible();
});

test('login, convite e mentor lendo e comentando o diário do aluno', async ({ browser }) => {
  const aluno = await browser.newPage({ baseURL: LOGIN_URL });
  const mentor = await browser.newPage({ baseURL: LOGIN_URL });

  // aluno cria a conta (assume os dados do PC, que aqui estão vazios) e gera o convite
  await aluno.goto('/');
  await aluno.getByRole('tab', { name: 'Criar conta' }).click();
  await aluno.getByLabel('Nome').fill('Aluna');
  await aluno.getByLabel('Usuário').fill('aluna');
  await aluno.getByLabel(/^Senha/).fill('senha-forte-123');
  await aluno.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(aluno.getByRole('button', { name: 'Sair' })).toBeVisible();
  await skipOnboarding(aluno);

  // um trade para o diário (via API da própria sessão do navegador)
  await aluno.goto('/#/operar');
  await aluno.getByRole('button', { name: '60x' }).click();
  await aluno.getByRole('button', { name: 'Abrir pregão' }).click();
  await aluno.waitForTimeout(6_000);
  await aluno.getByRole('button', { name: 'Pausar' }).click();
  await aluno.getByRole('button', { name: '1 ATR' }).click();
  await aluno.getByLabel('Quantidade (contratos)').fill('1');
  await aluno.getByRole('button', { name: /^Enviar bracket de compra/ }).click();
  await checklist(aluno);
  await aluno.getByRole('button', { name: 'Zerar posição' }).click();
  await expect(aluno.getByText('Sem posição aberta.')).toBeVisible();

  await aluno.goto('/#/conta');
  await aluno.getByRole('button', { name: 'Gerar convite para um mentor' }).click();
  const code = (await aluno.getByRole('status').locator('strong').innerText()).trim();
  expect(code).toMatch(/^[0-9A-F]{10}$/);

  // mentor cria a conta, resgata o convite, abre o diário da aluna e comenta
  await mentor.goto('/');
  await mentor.getByRole('tab', { name: 'Criar conta' }).click();
  await mentor.getByLabel('Nome').fill('Mentor');
  await mentor.getByLabel('Usuário').fill('mentor');
  await mentor.getByLabel(/^Senha/).fill('senha-forte-123');
  await mentor.getByRole('radio', { name: /^Mentor/ }).check();
  await mentor.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(mentor.getByText('Mentor (mentor)')).toBeVisible();
  await skipOnboarding(mentor);
  await mentor.goto('/#/conta');
  await mentor.getByLabel('Código de convite do aluno').fill(code);
  await mentor.getByRole('button', { name: 'Vincular' }).click();
  await mentor.getByRole('button', { name: /Aluna @aluna/ }).click();
  await expect(mentor.getByText('Diário de Aluna (só leitura)')).toBeVisible();
  await mentor.getByRole('button', { name: /T1$/ }).click();
  await mentor
    .getByLabel('Novo comentário')
    .fill('Bom stop; espere o candle fechar antes de entrar.');
  await mentor.getByRole('button', { name: 'Comentar' }).click();
  await expect(mentor.getByText('Bom stop; espere o candle fechar antes de entrar.')).toBeVisible();

  // a aluna vê o comentário no próprio diário
  await aluno.goto('/#/diario');
  await aluno.getByRole('button', { name: /T1$/ }).click();
  await expect(aluno.getByText('Bom stop; espere o candle fechar antes de entrar.')).toBeVisible();

  // sair volta para a tela de entrada
  await aluno.getByRole('button', { name: 'Sair' }).click();
  await expect(aluno.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await aluno.close();
  await mentor.close();
});
