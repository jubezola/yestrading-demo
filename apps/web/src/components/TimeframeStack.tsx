import type { TfTrend } from '@yestrading/engine';
import type { LiveSessionState } from '../lib/connection';
import {
  TF_CANDLE,
  TF_ROLE,
  candleCloseInSession,
  countdown,
  sessionStack,
  useChartTf,
  type StackVerdict,
} from '../lib/timeframes';

const TREND: Record<TfTrend, { mark: string; text: string; cls: string }> = {
  alta: { mark: '▲', text: 'Alta', cls: 'text-up' },
  baixa: { mark: '▼', text: 'Baixa', cls: 'text-down' },
  lateral: { mark: '▬', text: 'Lateral', cls: 'text-muted' },
};

const ALLOWED: Record<StackVerdict['allowed'], { text: string; cls: string }> = {
  long: { text: 'Só compra', cls: 'border-up/60 text-up' },
  short: { text: 'Só venda', cls: 'border-down/60 text-down' },
  both: { text: 'Os dois lados', cls: 'border-line text-muted' },
  none: { text: 'Nenhum lado', cls: 'border-warn/60 text-warn' },
};

/**
 * Stack de tempos gráficos: 1D e 4H dão a direção, 15m o setup e 5m o gatilho. Mostra a tendência
 * de cada um, quanto falta para a vela de cada um fechar e o veredito, para nenhuma decisão sair
 * de um tempo só. Clicar num tempo abre ele no gráfico.
 */
export function TimeframeStack({ session }: { session: LiveSessionState }) {
  const v = sessionStack(session);
  const { tf, setTf } = useChartTf();
  const allowed = ALLOWED[v.allowed];
  const live = session.status !== 'ended';

  return (
    <section aria-labelledby="stack-h" className="rounded border border-line bg-panel">
      <header className="flex items-baseline justify-between gap-2 border-b border-line px-3 py-1.5">
        <h2 id="stack-h" className="text-sm font-semibold">
          Stack de tempos
        </h2>
        <span className={`rounded border px-1.5 py-px text-xs ${allowed.cls}`}>{allowed.text}</span>
      </header>
      <table className="w-full text-xs">
        <caption className="sr-only">
          Tendência em cada tempo gráfico e tempo até a vela fechar
        </caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="px-3 py-1 text-left font-normal">
              Tempo
            </th>
            <th scope="col" className="py-1 text-left font-normal">
              Papel
            </th>
            <th scope="col" className="py-1 text-left font-normal">
              Tendência
            </th>
            <th scope="col" className="px-3 py-1 text-right font-normal">
              Vela fecha em
            </th>
          </tr>
        </thead>
        <tbody>
          {v.readings.map((r) => {
            const t = r.trend ? TREND[r.trend] : null;
            return (
              <tr key={r.tf} className={tf === r.tf ? 'bg-raised' : ''}>
                <th scope="row" className="px-3 py-1 text-left font-normal">
                  <button
                    type="button"
                    onClick={() => setTf(r.tf)}
                    aria-pressed={tf === r.tf}
                    aria-label={`${r.tf}: ${TF_CANDLE[r.tf]} (abrir no gráfico)`}
                    title={`${TF_CANDLE[r.tf]}: abrir no gráfico`}
                    className="font-semibold underline-offset-2 hover:underline"
                  >
                    {r.tf}
                  </button>
                </th>
                <td className="py-1 text-muted">{TF_ROLE[r.tf]}</td>
                <td className={`py-1 ${t?.cls ?? 'text-muted'}`}>
                  {t ? (
                    <>
                      <span aria-hidden>{t.mark}</span> {t.text}
                    </>
                  ) : (
                    'Sem dados'
                  )}
                </td>
                <td className="px-3 py-1 text-right tabular-nums">
                  {live ? countdown(candleCloseInSession(session, r.tf)) : '–'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-line px-3 py-2 text-xs">
        <p className="font-semibold" aria-live="polite">
          {v.title}
        </p>
        <p className="mt-0.5 text-muted">{v.detail}</p>
      </div>
    </section>
  );
}
