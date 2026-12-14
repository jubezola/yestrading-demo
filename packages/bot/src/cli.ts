import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze';
import { verdict } from './backtest';
import { configSchema, DEFAULT_CONFIG, INTERVAL_MS, loadConfig, type BotConfig } from './config';
import { fetchCandles } from './market/binance';
import { parseCandles, toCsv } from './market/csv';
import { addCommand, loadCandles, loadState, replay, updatePaper, writeJournal } from './paper';
import { costNote, developmentSection, equitySvg, summaryNote, validationSection } from './report';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = resolve(ROOT, 'data');
const DOCS = resolve(ROOT, '../../docs');
const CONFIG_FILE = resolve(ROOT, 'bot.config.json');

const HELP = `Bot de simulação do YeStrading (nunca envia ordens reais).

  pnpm bot baixar [--meses 24]        descarrega velas públicas
  pnpm bot backtest [--csv f.csv]     desenvolvimento (70%) e relatório
  pnpm bot backtest --validacao       corre a validação (30%), uma só vez
  pnpm bot analisar [--csv f.csv]     lê a última vela fechada (só leitura)
  pnpm bot simular [--uma-vez]        simulação ao vivo, ordens fictícias
  pnpm bot estado                     capital, posição e paragens
  pnpm bot parar                      deixa de abrir operações
  pnpm bot levantar --confirmo        levanta a paragem manual ou total

  --intervalo 5m|15m|1h|4h            usa outro intervalo, com ficheiros à parte`;

const args = process.argv.slice(2).filter((a) => a !== '--');
const command = args[0];
const has = (flag: string) => args.includes(flag);
const value = (flag: string) => (has(flag) ? args[args.indexOf(flag) + 1] : undefined);

const fileConfig: BotConfig = existsSync(CONFIG_FILE) ? loadConfig(CONFIG_FILE) : DEFAULT_CONFIG;
const asked = value('--intervalo');
if (has('--intervalo') && !(asked! in INTERVAL_MS)) {
  console.error(`Intervalo inválido: use ${Object.keys(INTERVAL_MS).join(', ')}.`);
  process.exit(1);
}
const config = configSchema.parse({
  ...fileConfig,
  market: { ...fileConfig.market, interval: asked ?? fileConfig.market.interval },
});
// outro intervalo é outra estratégia: relatório, validação e simulação à parte
const suffix =
  config.market.interval === fileConfig.market.interval ? '' : `-${config.market.interval}`;
const PAPER = resolve(DATA, `simulacao${suffix}`);
const intervalMs = INTERVAL_MS[config.market.interval];
const dataFile = resolve(DATA, `${config.market.symbol}-${config.market.interval}.csv`);

function readData() {
  const user = value('--csv');
  // o pnpm corre o script na pasta do pacote: caminhos relativos valem a partir de onde se chamou
  const path = user ? resolve(process.env.INIT_CWD ?? process.cwd(), user) : dataFile;
  if (!existsSync(path)) throw new Error(`Sem dados em ${path}. Corra "pnpm bot baixar".`);
  return { path, ...parseCandles(readFileSync(path, 'utf8'), intervalMs) };
}

async function download() {
  const months = Number(value('--meses') ?? 24);
  if (!(months > 0 && months <= 120)) throw new Error('--meses deve estar entre 1 e 120.');
  const now = Date.now();
  const candles = await fetchCandles({
    symbol: config.market.symbol,
    interval: config.market.interval,
    intervalMs,
    startTime: Math.floor((now - months * 30.44 * 86_400_000) / intervalMs) * intervalMs,
    now,
  });
  mkdirSync(DATA, { recursive: true });
  const text = toCsv(candles);
  const { gaps } = parseCandles(text, intervalMs);
  writeFileSync(dataFile, text);
  console.log(
    `${candles.length} velas de ${new Date(candles[0]!.t).toISOString()} a ${new Date(candles.at(-1)!.t).toISOString()} em ${dataFile}. Buracos: ${gaps}.`,
  );
}

function backtest() {
  const { candles, gaps, path } = readData();
  const split = Math.floor(candles.length * 0.7);
  const marker = resolve(DATA, `validacao${suffix}.json`);
  const used = existsSync(marker)
    ? (JSON.parse(readFileSync(marker, 'utf8')) as { markdown: string; dataHash: string })
    : null;
  const dataHash = createHash('sha256')
    .update(readFileSync(path))
    .update(JSON.stringify(config))
    .digest('hex');

  const dev = developmentSection(candles, config, split);
  writeJournal(
    resolve(DATA, 'backtest'),
    `diario-desenvolvimento${suffix}`,
    dev.result.trader.journal,
  );
  const curves = [{ label: 'Desenvolvimento', result: dev.result }];

  let validation = used
    ? used.dataHash === dataHash
      ? used.markdown
      : `${used.markdown}\n\n**Esta validação é de outros dados ou de outra configuração.**`
    : '## Validação (últimos 30%)\n\nAinda não foi corrida.';
  if (has('--validacao')) {
    if (used && !has('--repetir'))
      throw new Error(
        'A validação já foi usada. Repetir estraga o teste independente; se mesmo assim quiser, acrescente --repetir.',
      );
    const v = validationSection(candles, config, split, new Date().toISOString(), !!used);
    validation = v.markdown;
    writeFileSync(marker, JSON.stringify({ markdown: v.markdown, dataHash }));
    writeJournal(resolve(DATA, 'backtest'), `diario-validacao${suffix}`, v.result.trader.journal);
    curves.push({ label: 'Validação', result: v.result });
    console.log(`Validação: ${verdict(v.result.metrics)}`);
  }

  mkdirSync(DOCS, { recursive: true });
  writeFileSync(resolve(DOCS, `resultados-curva${suffix}.svg`), equitySvg(config.capital, curves));
  writeFileSync(
    resolve(DOCS, `resultados${suffix}.md`),
    [
      '# Resultados do backtest',
      '> Gerado por `pnpm bot backtest`. Um resultado passado não prevê o futuro e isto não é aconselhamento de investimento.',
      `Mercado: ${config.market.symbol}, velas de ${config.market.interval}, ${candles.length} velas, ${gaps} buraco(s) nos dados.`,
      summaryNote(dev.result, config),
      costNote(config),
      dev.markdown,
      validation,
      `![Curva de capital](resultados-curva${suffix}.svg)`,
    ].join('\n\n') + '\n',
  );
  console.log(`Desenvolvimento: ${verdict(dev.result.metrics)}`);
  console.log(`Relatório em ${resolve(DOCS, `resultados${suffix}.md`)}`);
}

function showAnalysis() {
  const state = loadState(PAPER);
  const { candles } =
    value('--csv') || !state ? readData() : { candles: loadCandles(PAPER, state.config) };
  const trader = state ? replay(state, loadCandles(PAPER, state.config)) : null;
  const last = candles.at(-1)!;
  console.log(
    `${config.market.symbol} ${config.market.interval} · última vela fechada: ${new Date(last.t).toISOString()} · fecho ${last.c} · DEMONSTRAÇÃO`,
  );
  for (const side of analyze(candles, config, trader?.limits ?? null)) {
    console.log(`\n${side.direction.toUpperCase()}`);
    for (const c of side.checks)
      console.log(`  ${c.criterion.padEnd(16)} ${c.status.padEnd(16)} ${c.evidence}`);
    if (side.levels) {
      const l = side.levels;
      console.log(
        `  Entrada ${l.entry.toFixed(2)} · stop ${l.stop.toFixed(2)} · alvo ${l.target.toFixed(2)}`,
      );
      console.log(`  ${l.sizing}`);
    }
  }
  console.log('Isto não é uma indicação para comprar ou vender: a decisão é sua.');
}

async function simulate() {
  for (;;) {
    try {
      const r = await updatePaper(PAPER, config, Date.now());
      for (const e of r.news) console.log(`${e.time} ${e.direction} ${e.kind}: ${e.reason}`);
      const s = r.trader.limits.state;
      console.log(
        `${new Date().toISOString()} · ${r.fetched} vela(s) nova(s) · capital fictício ${s.equity.toFixed(2)}${r.stale ? ' · DADOS EM ATRASO: não decide' : ''}`,
      );
    } catch (e) {
      console.error(`Falhou: ${(e as Error).message}`);
      if (has('--uma-vez')) throw e;
    }
    if (has('--uma-vez')) return;
    const next = (Math.floor(Date.now() / intervalMs) + 1) * intervalMs + 5_000;
    await new Promise((ok) => setTimeout(ok, next - Date.now()));
  }
}

function status() {
  const state = loadState(PAPER);
  if (!state) return console.log('Ainda não há simulação. Corra "pnpm bot simular".');
  const t = replay(state, loadCandles(PAPER, state.config));
  console.log({
    ambiente: 'DEMONSTRAÇÃO (ordens fictícias)',
    desde: new Date(state.startedAt).toISOString(),
    ultimaVela: t.last ? new Date(t.last.t).toISOString() : null,
    operacoes: t.trades.length,
    posicao: t.position,
    ...t.limits.state,
  });
}

async function main() {
  switch (command) {
    case 'baixar':
      return download();
    case 'backtest':
      return backtest();
    case 'analisar':
      return showAnalysis();
    case 'simular':
      return simulate();
    case 'estado':
      return status();
    case 'parar':
      return console.log(
        addCommand(PAPER, 'parar', Date.now())
          ? 'Parado: não abre novas operações. Uma posição aberta mantém o stop e o alvo.'
          : 'Não há simulação.',
      );
    case 'levantar':
      if (!has('--confirmo'))
        throw new Error('Só o dono levanta a paragem: acrescente --confirmo.');
      return console.log(
        addCommand(PAPER, 'levantar', Date.now()) ? 'Paragem levantada.' : 'Não há simulação.',
      );
    default:
      console.log(HELP);
  }
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
