import { SCENARIO_LABELS, SPEEDS, VENUES, type VenueId } from '@yestrading/shared';
import type { LiveSessionState } from '../lib/connection';
import { send } from '../lib/connection';
import { askConfirm } from '../lib/confirm';
import { price as fmtPrice, stepTimes } from '../lib/format';
import { getInstrument } from '@yestrading/shared';
import { getLocale } from '../lib/i18n';

export function SessionBar({ session }: { session: LiveSessionState }) {
  const spec = getInstrument(session.meta.symbol);
  const venue = VENUES[session.meta.venueId as VenueId];
  const m = session.market;
  const times = stepTimes(session.meta.openEpochMs, m.step, session.meta.venueId);
  const progress = m.step / Math.max(1, session.meta.totalSteps - 1);
  const ended = session.status === 'ended';
  const change = m.last - session.meta.prevClose;
  const nextEvent = session.meta.calendar.find((e) => e.step > m.step);

  async function end() {
    if (
      await askConfirm(
        'Encerrar o pregão agora? Ordens são canceladas e a posição é zerada a mercado.',
      )
    )
      send({ type: 'session.control', action: 'end' });
  }

  return (
    <section aria-label="Sessão" className="border-b border-line bg-panel">
      <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2 lg:px-4">
        <div className="flex items-baseline gap-3">
          <p className="text-xl font-semibold">{spec.symbol}</p>
          <p className="text-xl font-medium tabular-nums">{fmtPrice(m.last, spec.priceDecimals)}</p>
          <p className={`text-sm ${change >= 0 ? 'text-up' : 'text-down'}`}>
            {change >= 0 ? '+' : ''}
            {((change / session.meta.prevClose) * 100).toLocaleString(getLocale(), {
              maximumFractionDigits: 2,
            })}
            %
          </p>
        </div>
        <div className="flex items-baseline gap-4">
          <p>
            <span className="text-xs text-muted">{venue.name} </span>
            <span className="text-lg font-medium">{times.exchange}</span>
          </p>
          <p>
            <span className="text-xs text-muted">Lisboa </span>
            <span className="text-lg font-medium">{times.local}</span>
          </p>
        </div>
        <p className="text-xs text-muted">
          Código do dia <span className="text-text">{session.meta.seed}</span>
          <span className="mx-2">|</span>
          <span className="text-text">{session.meta.mode === 'prova' ? 'Prova' : 'Treino'}</span>
          {session.meta.replay && (
            <>
              {' · '}
              <span className="text-text">
                Replay {session.meta.replay.name} ({session.meta.replay.date})
              </span>
              {session.market.step > session.meta.replay.dataEndStep && (
                <span className="text-warn"> · fim dos dados importados</span>
              )}
            </>
          )}
          {session.meta.scenario !== 'auto' && (
            <>
              {' · '}
              <span className="text-text">{SCENARIO_LABELS[session.meta.scenario]}</span>
            </>
          )}
          {nextEvent && (
            <>
              <span className="mx-2">|</span>
              Próximo evento{' '}
              <span className="text-warn">
                {nextEvent.time} {nextEvent.name}
              </span>
            </>
          )}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {ended ? (
            <span className="text-sm text-muted">Pregão encerrado</span>
          ) : (
            <>
              <div
                role="group"
                aria-label="Velocidade"
                className="flex rounded border border-line p-0.5"
              >
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={session.speed === s}
                    onClick={() => send({ type: 'session.control', action: 'speed', speed: s })}
                    className={`rounded-[3px] px-2 py-0.5 text-xs ${session.speed === s ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  send({ type: 'session.control', action: session.paused ? 'resume' : 'pause' })
                }
                className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised"
              >
                {session.paused ? 'Continuar' : 'Pausar'}
              </button>
              {session.meta.replay && (
                <button
                  type="button"
                  onClick={() => send({ type: 'session.control', action: 'bar' })}
                  className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised"
                  title="Avança até o início da próxima barra dos dados importados"
                >
                  Próxima barra
                </button>
              )}
              <button
                type="button"
                onClick={() => send({ type: 'session.control', action: 'skip' })}
                className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised"
                title="Avança até a próxima execução, notícia ou 30 minutos"
              >
                Pular para o próximo evento
              </button>
              <button
                type="button"
                onClick={() => void end()}
                className="rounded border border-line px-2.5 py-1 text-xs text-muted hover:text-down"
              >
                Encerrar pregão
              </button>
            </>
          )}
        </div>
      </div>
      <div className="h-1 bg-line" aria-hidden>
        <div className="h-1 bg-brand/70" style={{ width: `${progress * 100}%` }} />
      </div>
      {session.status === 'closing' && (
        <p className="bg-warn/15 px-4 py-1 text-xs text-warn">
          Janela de zeragem: posições foram encerradas e só ordens que reduzem posição são aceitas.
        </p>
      )}
    </section>
  );
}
