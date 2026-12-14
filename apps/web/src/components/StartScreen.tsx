import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_LOCAL_TIME_ZONE,
  INSTRUMENTS,
  SPEEDS,
  VENUES,
  getInstrument,
  tickValueMinor,
  venueStatus,
  zonedDate,
  SCENARIOS,
  SCENARIO_LABELS,
  type Scenario,
  type SessionMode,
  type Speed,
} from '@yestrading/shared';
import { totalSteps } from '@yestrading/engine';
import { fetchAccounts, resetAccount } from '../lib/api';
import { askConfirm } from '../lib/confirm';
import { pushToast, send, useConnection } from '../lib/connection';
import { money } from '../lib/format';
import { useNow } from '../lib/useNow';
import { hashParam } from '../lib/router';
import { getLocale } from '../lib/i18n';
import { ReplayPanel, type ReplayChoice } from './ReplayPanel';
import { MarketFocus, useMarketFocus } from './MarketFocus';

const SCENARIO_HINT: Record<Scenario, string> = {
  auto: 'Regimes sorteados ao longo do dia, como num pregão comum.',
  trend_up: 'Tendência de alta na maior parte do dia: treine pullbacks a favor.',
  trend_down: 'Tendência de baixa na maior parte do dia: treine vendas a favor.',
  range: 'Dia lateral, com reversão à média: cuidado com rompimentos falsos.',
  gap: 'Abertura longe do fechamento anterior: treine gap-and-go e paciência na abertura.',
  flash_crash: 'Queda brusca no meio do pregão, com spread largo: treine stop e tamanho.',
  news_day: 'Todos os eventos do calendário com impacto alto: spreads e saltos maiores.',
  low_liquidity: 'Pouco volume, spread largo e livro raso: a derrapagem aparece.',
};

/** Sessão compacta: a menor velocidade que faz o pregão inteiro caber em até 60 minutos. */
function compactSpeed(symbol: string): Speed {
  const steps = totalSteps(VENUES[getInstrument(symbol).venue]);
  return SPEEDS.find((s) => steps / s / 60 <= 60) ?? 60;
}

export function StartScreen() {
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: fetchAccounts });
  const conn = useConnection((s) => s.state);
  const now = useNow(1000);
  // o desafio sincronizado e os exercícios do currículo abrem com código/cenário pré-preenchidos
  const [seed, setSeed] = useState(
    () => hashParam('seed') ?? zonedDate(Date.now(), DEFAULT_LOCAL_TIME_ZONE),
  );
  const [mode, setMode] = useState<SessionMode>(() =>
    hashParam('mode') === 'prova' ? 'prova' : 'treino',
  );
  const [scenario, setScenario] = useState<Scenario>(
    () => SCENARIOS.find((x) => x === hashParam('scenario')) ?? 'auto',
  );
  // fonte do mercado: sintético (código do dia) ou replay de dados importados
  const [source, setSource] = useState<'sintetico' | 'replay'>('sintetico');
  const [replay, setReplay] = useState<ReplayChoice | null>(null);
  const [chosenAccount, setAccountId] = useState<string | null>(null);
  // mercado de foco: vem selecionado até o aluno escolher outro instrumento
  const focusState = useMarketFocus();
  const fitOf = (s: string) => focusState.ranked?.find((f) => f.symbol === s);
  const [chosenSymbol, setChosenSymbol] = useState<string | null>(null);
  const symbol = chosenSymbol ?? focusState.focus?.symbol ?? 'WINSIM';
  // velocidade: a compacta do instrumento, até o aluno escolher outra
  const [speedChoice, setSpeed] = useState<Speed | null>(null);
  const speed = speedChoice ?? compactSpeed(symbol);
  function pickSymbol(s: string) {
    setChosenSymbol(s);
    setSpeed(null);
    setAccountId(null);
  }
  const spec = getInstrument(symbol);
  const venue = VENUES[spec.venue];
  const fit = fitOf(symbol);

  // conta padrão: a da moeda do instrumento (até o usuário escolher outra)
  const fallback = accounts.data?.find((a) => a.currency === spec.currency) ?? accounts.data?.[0];
  const account = accounts.data?.find((a) => a.id === chosenAccount) ?? fallback;
  const accountId = account?.id ?? null;
  const minutes = useMemo(() => Math.round(totalSteps(venue) / 60 / speed), [venue, speed]);

  const useReplay = source === 'replay' && replay !== null && replay.date !== '';
  function start() {
    if (!accountId) return;
    send({
      type: 'session.start',
      symbol,
      seed: seed.trim() || 'treino',
      accountId,
      speed,
      mode,
      scenario: useReplay ? 'auto' : scenario,
      ...(useReplay ? { replay: { datasetId: replay.datasetId, date: replay.date } } : {}),
    });
  }

  async function reset() {
    if (!account) return;
    if (
      !(await askConfirm(
        `Resetar a conta ${account.currency}? O histórico é arquivado e o saldo volta a ${money(account.initialMinor, account.currency)}.`,
      ))
    )
      return;
    try {
      await resetAccount(account.id);
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      pushToast({ kind: 'risk', tone: 'success', text: `Conta ${account.currency} resetada.` });
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao resetar.',
      });
    }
  }

  const status = venueStatus(venue, now);

  return (
    <main className="mx-auto grid max-w-[1200px] gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:px-6">
      <MarketFocus state={focusState} selected={symbol} onUse={pickSymbol} />
      <section aria-labelledby="start-h" className="rounded border border-line bg-panel">
        <header className="border-b border-line px-4 py-3">
          <h2 id="start-h" className="text-xl font-semibold">
            Abrir um pregão simulado
          </h2>
          <p className="mt-1 text-sm text-muted">
            O mercado é gerado no seu PC a partir do código do dia. Mesmo código, mesmo pregão: dá
            para operar o mesmo dia que outra pessoa e comparar.
          </p>
        </header>
        <div className="space-y-4 p-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted">Mercado</span>
            <div
              role="group"
              aria-label="Fonte do mercado"
              className="flex w-fit rounded border border-line p-0.5"
            >
              {(
                [
                  ['sintetico', 'Sintético'],
                  ['replay', 'Replay de dados reais (CSV)'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={source === id}
                  onClick={() => setSource(id)}
                  className={`rounded-[3px] px-3 py-1 text-sm ${source === id ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {source === 'replay' && (
            <ReplayPanel
              value={replay}
              onChange={(c) => {
                setReplay(c);
                if (c && c.symbol !== symbol) pickSymbol(c.symbol);
              }}
            />
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor="s-symbol" className="text-xs text-muted">
              Instrumento
            </label>
            <select
              id="s-symbol"
              value={symbol}
              disabled={source === 'replay'}
              onChange={(e) => {
                pickSymbol(e.target.value);
              }}
              className="rounded border border-line bg-bg px-2 py-1.5"
            >
              {INSTRUMENTS.map((i) => {
                const v = fitOf(i.symbol)?.verdict;
                return (
                  <option key={i.symbol} value={i.symbol}>
                    {v === 'foco' ? '★ ' : ''}
                    {i.symbol}: {i.name} ({i.mirrors})
                    {v === 'foco'
                      ? ' · foco'
                      : v === 'alternativa'
                        ? ' · alternativa'
                        : v === 'evitar'
                          ? ' · evitar'
                          : ''}
                  </option>
                );
              })}
            </select>
            {fit && fit.verdict !== 'foco' && focusState.focus && (
              <p
                className={`rounded border px-2 py-1.5 text-xs ${fit.verdict === 'evitar' ? 'border-warn/60' : 'border-line'}`}
              >
                {fit.verdict === 'evitar' ? 'Fora do foco: ' : 'Alternativa ao foco: '}
                {fit.blocker ?? fit.cons[0] ?? `seu foco é ${focusState.focus.symbol}.`}{' '}
                <button
                  type="button"
                  onClick={() => pickSymbol(focusState.focus!.symbol)}
                  className="underline"
                >
                  Voltar para {focusState.focus.symbol}
                </button>
              </p>
            )}
            <p className="text-xs text-muted">
              {venue.name}, {venue.open} às {venue.close} ({venue.timeZone.replace('_', ' ')}). Tick{' '}
              {spec.tickSize.toLocaleString(getLocale(), { maximumFractionDigits: 5 })} vale{' '}
              {money(tickValueMinor(spec), spec.currency)}.
              {status.phase === 'open' ? ' O pregão real está aberto agora.' : ''}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="s-seed" className="text-xs text-muted">
                Código do dia
              </label>
              <input
                id="s-seed"
                value={seed}
                maxLength={40}
                onChange={(e) => setSeed(e.target.value)}
                className="rounded border border-line bg-bg px-2 py-1.5"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="s-account" className="text-xs text-muted">
                Conta
              </label>
              <select
                id="s-account"
                value={accountId ?? ''}
                onChange={(e) => setAccountId(e.target.value)}
                className="rounded border border-line bg-bg px-2 py-1.5"
                disabled={!accounts.data}
              >
                {accounts.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.currency}: {money(a.balanceMinor, a.currency)}
                  </option>
                ))}
              </select>
              {account && account.currency !== spec.currency && (
                <p className="text-xs text-warn">
                  Resultado convertido de {spec.currency} para {account.currency} com spread de
                  câmbio.
                </p>
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted">Modo</span>
              <div
                role="group"
                aria-label="Modo"
                className="flex w-fit rounded border border-line p-0.5"
              >
                {(['treino', 'prova'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={`rounded-[3px] px-3 py-1 text-sm ${mode === m ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
                  >
                    {m === 'treino' ? 'Treino' : 'Prova'}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted">
                {mode === 'treino'
                  ? 'Scanner ligado: o coach avisa quando um setup do playbook aparece e explica os critérios.'
                  : 'Sem scanner: você identifica os setups sozinho.'}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="s-scenario" className="text-xs text-muted">
                Cenário
              </label>
              <select
                id="s-scenario"
                value={source === 'replay' ? 'auto' : scenario}
                disabled={source === 'replay'}
                onChange={(e) => setScenario(e.target.value as Scenario)}
                className="rounded border border-line bg-bg px-2 py-1.5"
              >
                {SCENARIOS.map((x) => (
                  <option key={x} value={x}>
                    {SCENARIO_LABELS[x]}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted">{SCENARIO_HINT[scenario]}</p>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted">Velocidade</span>
            <div
              role="group"
              aria-label="Velocidade"
              className="flex w-fit rounded border border-line p-0.5"
            >
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={speed === s}
                  onClick={() => setSpeed(s)}
                  className={`rounded-[3px] px-3 py-1 text-sm ${speed === s ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
                >
                  {s}x
                </button>
              ))}
            </div>
            <p className="text-xs text-muted">
              O pregão inteiro leva cerca de{' '}
              {minutes >= 60
                ? `${Math.floor(minutes / 60)} h ${minutes % 60} min`
                : `${minutes} min`}{' '}
              nessa velocidade. Dá para mudar durante a sessão.
            </p>
          </div>
          {accounts.isError && (
            <p className="text-sm text-down">
              Não foi possível carregar as contas. Confira se o servidor está rodando.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={start}
              disabled={!accountId || conn !== 'open' || (source === 'replay' && !useReplay)}
              className="rounded bg-brand px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
            >
              Abrir pregão
            </button>
            {account && (
              <button
                type="button"
                onClick={() => void reset()}
                className="text-sm text-muted underline hover:text-text"
              >
                Resetar conta {account.currency}
              </button>
            )}
          </div>
        </div>
      </section>
      <section aria-labelledby="why-h" className="space-y-3 text-sm">
        <h2 id="why-h" className="text-lg font-semibold">
          Antes de começar
        </h2>
        <p>
          Toda ordem nasce como bracket: entrada, stop e alvo. A boleta calcula o tamanho pelo stop
          e pelo seu risco por trade.
        </p>
        <p>
          A corretora aplica seus limites: perda diária e semanal, número de trades e pausa
          obrigatória depois de perdas seguidas. Bateu o limite, novas entradas ficam bloqueadas até
          o próximo pregão.
        </p>
        <p className="text-muted">
          No Brasil, 97% de quem fez day trade de mini-índice por mais de 300 dias perdeu dinheiro.
          O simulador não é mais fácil que o mercado real: entradas aleatórias perdem depois dos
          custos. Ele serve para treinar processo, risco e disciplina.
        </p>
      </section>
    </main>
  );
}
