import { DecimalInput } from '../components/DecimalInput';
import { useState } from 'react';
import {
  EMOTIONS,
  EMOTION_LABELS,
  INSTRUMENTS,
  PLAYBOOK,
  tradingPlanSchema,
  type TradingPlan,
} from '@yestrading/shared';
import { pushToast } from '../lib/connection';
import { usePlan } from '../lib/plan';

function NumberField({
  label,
  value,
  onChange,
  suffix,
  step = 1,
  nullable,
  hint,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  suffix?: string;
  step?: number;
  nullable?: boolean;
  hint?: string;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>
        {label}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <span className="flex items-center gap-1">
        <DecimalInput
          value={value}
          data-step={step}
          placeholder={nullable ? 'sem limite' : undefined}
          onValue={(v) => onChange(v === null ? (nullable ? null : 0) : v)}
          className="w-24 rounded border border-line bg-bg px-2 py-1 text-right"
        />
        {suffix && <span className="w-4 text-muted">{suffix}</span>}
      </span>
    </label>
  );
}

const toPct = (x: number | null) => (x === null ? null : Number((x * 100).toFixed(3)));
const fromPct = (x: number | null) => (x === null ? null : x / 100);

function PlanForm({
  initial,
  onSave,
}: {
  initial: TradingPlan;
  onSave: (p: TradingPlan) => Promise<unknown>;
}) {
  const [p, setP] = useState<TradingPlan>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TradingPlan>(k: K, v: TradingPlan[K]) =>
    setP((x) => ({ ...x, [k]: v }));
  const toggle = <T,>(list: readonly T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  async function save() {
    const parsed = tradingPlanSchema.safeParse(p);
    if (!parsed.success) {
      setError(
        `Revise: ${[...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(', ')}. Risco por trade vai de 0,05% a 5%; mercados e setups precisam de pelo menos um item.`,
      );
      return;
    }
    setError(null);
    try {
      await onSave(parsed.data);
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: 'Plano salvo. Os limites da corretora valem a partir do próximo pregão.',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar.');
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="grid gap-4 lg:grid-cols-2"
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-line bg-bg/95 py-2 lg:col-span-2">
        <button type="submit" className="rounded bg-brand px-4 py-2 text-sm font-semibold text-bg">
          Salvar plano
        </button>
        {error && (
          <p role="alert" className="text-sm text-down">
            {error}
          </p>
        )}
      </div>
      <section className="space-y-3 rounded border border-line bg-panel p-4">
        <h3 className="font-semibold">Risco e limites</h3>
        <p className="text-xs text-muted">
          A corretora aplica estes limites: bateu a perda máxima, novas entradas ficam bloqueadas
          até o próximo pregão.
        </p>
        <NumberField
          label="Risco por trade"
          suffix="%"
          step={0.1}
          value={toPct(p.riskPerTradePct)}
          onChange={(v) => set('riskPerTradePct', fromPct(v) ?? 0)}
          hint="Usado pela boleta para calcular o tamanho"
        />
        <NumberField
          label="R:R mínimo"
          step={0.1}
          value={p.minRR}
          onChange={(v) => set('minRR', v ?? 0)}
        />
        <NumberField
          label="Perda diária máxima"
          suffix="%"
          step={0.1}
          nullable
          value={toPct(p.maxDailyLossPct)}
          onChange={(v) => set('maxDailyLossPct', fromPct(v))}
        />
        <NumberField
          label="Perda diária máxima em R"
          step={0.5}
          nullable
          value={p.maxDailyLossR}
          onChange={(v) => set('maxDailyLossR', v)}
        />
        <NumberField
          label="Perda semanal máxima"
          suffix="%"
          step={0.1}
          nullable
          value={toPct(p.maxWeeklyLossPct)}
          onChange={(v) => set('maxWeeklyLossPct', fromPct(v))}
        />
        <NumberField
          label="Trades por dia"
          nullable
          value={p.maxTradesPerDay}
          onChange={(v) => set('maxTradesPerDay', v)}
        />
        <NumberField
          label="Pausa após perdas seguidas"
          nullable
          value={p.pauseAfterConsecutiveLosses}
          onChange={(v) => set('pauseAfterConsecutiveLosses', v)}
        />
        <NumberField
          label="Duração da pausa"
          suffix="min"
          value={p.pauseMinutes}
          onChange={(v) => set('pauseMinutes', v ?? 15)}
        />
      </section>

      <section className="space-y-3 rounded border border-line bg-panel p-4">
        <h3 className="font-semibold">Disciplina e horários</h3>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={p.disciplineMode}
            onChange={(e) => set('disciplineMode', e.target.checked)}
            className="mt-1"
          />
          <span>
            Modo disciplina
            <span className="block text-xs text-muted">
              Abrir posição exige o checklist pré-trade (setup, motivo, confiança e estado
              emocional).
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={p.followTimeframeStack}
            onChange={(e) => set('followTimeframeStack', e.target.checked)}
            className="mt-1"
          />
          <span>
            Seguir o stack de tempos (1D, 4H, 15m, 5m)
            <span className="block text-xs text-muted">
              Só operar no lado que o 1D e o 4H permitem; com os dois em conflito, não operar. O 15m
              é o setup e o 5m o gatilho. Entrada contra o stack fica marcada no diário.
            </span>
          </span>
        </label>
        <NumberField
          label="Não operar nos primeiros"
          suffix="min"
          value={p.avoidFirstMinutes}
          onChange={(v) => set('avoidFirstMinutes', v ?? 0)}
        />
        <NumberField
          label="Não abrir nos últimos antes da zeragem"
          suffix="min"
          value={p.avoidLastMinutes}
          onChange={(v) => set('avoidLastMinutes', v ?? 0)}
        />
        <NumberField
          label="Distância de eventos do calendário"
          suffix="min"
          value={p.eventBufferMinutes}
          onChange={(v) => set('eventBufferMinutes', v ?? 0)}
          hint="± minutos em volta de cada notícia"
        />
        <fieldset className="space-y-1 text-sm">
          <legend className="mb-1">Janelas proibidas (horário da bolsa)</legend>
          {p.avoidWindows.map((w, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="time"
                value={w.start}
                onChange={(e) =>
                  set(
                    'avoidWindows',
                    p.avoidWindows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)),
                  )
                }
                className="rounded border border-line bg-bg px-2 py-1"
                aria-label="Início"
              />
              <span className="text-muted">até</span>
              <input
                type="time"
                value={w.end}
                onChange={(e) =>
                  set(
                    'avoidWindows',
                    p.avoidWindows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)),
                  )
                }
                className="rounded border border-line bg-bg px-2 py-1"
                aria-label="Fim"
              />
              <button
                type="button"
                onClick={() =>
                  set(
                    'avoidWindows',
                    p.avoidWindows.filter((_, j) => j !== i),
                  )
                }
                className="text-xs text-muted underline hover:text-down"
              >
                Remover
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={p.avoidWindows.length >= 10}
            onClick={() =>
              set('avoidWindows', [...p.avoidWindows, { start: '12:00', end: '13:30' }])
            }
            className="rounded border border-line px-2 py-1 text-xs hover:bg-raised"
          >
            Adicionar janela
          </button>
        </fieldset>
        <fieldset className="text-sm">
          <legend className="mb-1">Não operar quando estiver</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {EMOTIONS.map((e) => (
              <label key={e} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={p.blockedEmotions.includes(e)}
                  onChange={() => set('blockedEmotions', toggle(p.blockedEmotions, e))}
                />
                {EMOTION_LABELS[e]}
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="space-y-2 rounded border border-line bg-panel p-4">
        <h3 className="font-semibold">Mercados</h3>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          {INSTRUMENTS.map((i) => (
            <label key={i.symbol} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={p.markets.includes(i.symbol)}
                onChange={() => set('markets', toggle(p.markets, i.symbol))}
              />
              {i.symbol}
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-2 rounded border border-line bg-panel p-4 lg:row-span-2">
        <h3 className="font-semibold">Playbook</h3>
        <p className="text-xs text-muted">
          Marque os setups que você opera. Entradas com setup fora desta lista ficam marcadas como
          fora do plano.
        </p>
        <ul className="space-y-2">
          {PLAYBOOK.map((s) => (
            <li key={s.id} className="rounded border border-line/70 p-2.5">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={p.setups.includes(s.id)}
                  onChange={() => set('setups', toggle(p.setups, s.id))}
                  className="mt-1"
                />
                <span>
                  <span className="font-semibold">{s.name}</span>
                  <span className="block text-muted">{s.summary}</span>
                </span>
              </label>
              <details className="mt-1 pl-6 text-xs">
                <summary className="cursor-pointer text-muted">Regras</summary>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-muted">Condição</dt>
                  <dd>{s.condition}</dd>
                  <dt className="text-muted">Entrada</dt>
                  <dd>{s.entry}</dd>
                  <dt className="text-muted">Stop</dt>
                  <dd>{s.stop}</dd>
                  <dt className="text-muted">Alvo</dt>
                  <dd>{s.target}</dd>
                  <dt className="text-muted">Invalida</dt>
                  <dd>{s.invalidation}</dd>
                  <dt className="text-muted">Atenção</dt>
                  <dd>{s.note}</dd>
                </dl>
              </details>
            </li>
          ))}
        </ul>
      </section>
    </form>
  );
}

export function PlanPage() {
  const { plan, save, loading, error } = usePlan();
  return (
    <main className="mx-auto max-w-[1400px] space-y-3 px-4 py-4 lg:px-6">
      <div>
        <h2 className="text-xl font-semibold">Plano de trading</h2>
        <p className="text-sm text-muted">
          O app e a corretora checam cada trade contra este plano. O resultado aparece no diário e
          no custo da indisciplina.
        </p>
      </div>
      {loading ? (
        <p className="text-sm text-muted">Carregando o plano…</p>
      ) : error ? (
        <p className="text-sm text-down">Não foi possível carregar o plano.</p>
      ) : (
        <PlanForm initial={plan} onSave={save} />
      )}
    </main>
  );
}
