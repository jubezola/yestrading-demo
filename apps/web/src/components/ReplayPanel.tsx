import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { INSTRUMENTS, VENUES, getInstrument } from '@yestrading/shared';
import { askConfirm } from '../lib/confirm';
import { pushToast } from '../lib/connection';
import { getJson } from '../lib/api';

export interface ReplayDay {
  date: string;
  bars: number;
  firstTime: string;
  lastTime: string;
}
export interface Dataset {
  id: string;
  name: string;
  symbol: string;
  format: string;
  timeZone: string;
  intervalSec: number | null;
  days: ReplayDay[];
}
export interface ReplayChoice {
  datasetId: string;
  date: string;
  symbol: string;
}

const H = { 'content-type': 'application/json', 'x-yes-client': '1' };
const FORMAT: Record<string, string> = {
  tradingview: 'TradingView',
  metatrader: 'MetaTrader',
  profit: 'Profit',
  generic: 'CSV genérico',
};

/** Dados reais importados (CSV) para o modo replay: importar, escolher o dataset e o dia. */
export function ReplayPanel({
  value,
  onChange,
}: {
  value: ReplayChoice | null;
  onChange: (c: ReplayChoice | null) => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['datasets'],
    queryFn: () => getJson<Dataset[]>('/api/datasets'),
  });
  const file = useRef<HTMLInputElement>(null);
  const [symbol, setSymbol] = useState('WINSIM');
  const [timeZone, setTimeZone] = useState(VENUES[getInstrument('WINSIM').venue].timeZone);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ warnings: string[]; errors: string[] } | null>(null);
  const ds = q.data?.find((d) => d.id === value?.datasetId);

  const pick = (d: Dataset | undefined, date?: string) =>
    onChange(
      d ? { datasetId: d.id, date: date ?? d.days.at(-1)?.date ?? '', symbol: d.symbol } : null,
    );

  async function importFile(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    setReport(null);
    try {
      const csv = await f.text();
      const r = await fetch('/api/datasets', {
        method: 'POST',
        headers: H,
        body: JSON.stringify({
          name: f.name.replace(/\.(csv|txt)$/i, '').slice(0, 60),
          symbol,
          timeZone,
          csv,
        }),
      });
      const body = (await r.json()) as {
        id?: string;
        message?: string;
        errors?: string[];
        warnings?: string[];
        bars?: number;
        format?: string;
      };
      if (!r.ok) {
        setReport({
          warnings: [],
          errors: [body.message ?? 'Falha na importação.', ...(body.errors ?? []).slice(1)],
        });
        return;
      }
      setReport({ warnings: body.warnings ?? [], errors: body.errors ?? [] });
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: `${body.bars} barras importadas (${FORMAT[body.format ?? ''] ?? body.format}).`,
      });
      const list = await qc.fetchQuery({
        queryKey: ['datasets'],
        queryFn: () => getJson<Dataset[]>('/api/datasets'),
      });
      pick(list.find((d) => d.id === body.id));
    } catch (e) {
      pushToast({
        kind: 'reject',
        tone: 'error',
        text: e instanceof Error ? e.message : 'Falha ao ler o arquivo.',
      });
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  }

  async function remove(d: Dataset) {
    if (
      !(await askConfirm(
        `Apagar o dataset "${d.name}"? Os trades feitos com ele continuam no diário, sem a análise de mercado do coach.`,
      ))
    )
      return;
    const r = await fetch(`/api/datasets/${d.id}`, { method: 'DELETE', headers: H });
    if (!r.ok) {
      const b = (await r.json().catch(() => ({}))) as { message?: string };
      pushToast({ kind: 'reject', tone: 'error', text: b.message ?? 'Não foi possível apagar.' });
      return;
    }
    if (value?.datasetId === d.id) onChange(null);
    await qc.invalidateQueries({ queryKey: ['datasets'] });
  }

  return (
    <div className="space-y-3 rounded border border-line bg-bg px-3 py-3">
      <p className="text-xs text-muted">
        Importe OHLCV exportado do Profit, MetaTrader ou TradingView. Cada barra vira um caminho por
        segundo que respeita abertura, máxima, mínima e fechamento; o futuro continua escondido.
        Notícias do calendário fictício não entram.
      </p>
      {q.data && q.data.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 text-xs">
            <label htmlFor="rp-dataset" className="text-muted">
              Dataset
            </label>
            <select
              id="rp-dataset"
              value={value?.datasetId ?? ''}
              onChange={(e) => pick(q.data.find((d) => d.id === e.target.value))}
              className="rounded border border-line bg-panel px-2 py-1.5 text-sm"
            >
              <option value="">Escolha</option>
              {q.data.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.symbol}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 text-xs">
            <label htmlFor="rp-day" className="text-muted">
              Dia
            </label>
            <select
              id="rp-day"
              value={value?.date ?? ''}
              onChange={(e) => ds && pick(ds, e.target.value)}
              disabled={!ds}
              className="rounded border border-line bg-panel px-2 py-1.5 text-sm"
            >
              {ds?.days.map((d) => (
                <option key={d.date} value={d.date}>
                  {d.date.split('-').reverse().join('/')} · {d.bars} barras, {d.firstTime}–
                  {d.lastTime}
                </option>
              ))}
            </select>
          </div>
          {ds && (
            <p className="text-xs text-muted sm:col-span-2">
              {FORMAT[ds.format] ?? ds.format}, barras de {Math.round((ds.intervalSec ?? 60) / 60)}{' '}
              min, fuso {ds.timeZone}.{' '}
              <button type="button" onClick={() => void remove(ds)} className="text-down underline">
                Apagar dataset
              </button>
            </p>
          )}
        </div>
      )}
      <fieldset className="space-y-2 border-t border-line pt-3">
        <legend className="text-xs text-muted">Importar CSV</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 text-xs">
            <label htmlFor="rp-symbol" className="text-muted">
              Instrumento dos dados
            </label>
            <select
              id="rp-symbol"
              value={symbol}
              onChange={(e) => {
                setSymbol(e.target.value);
                setTimeZone(VENUES[getInstrument(e.target.value).venue].timeZone);
              }}
              className="rounded border border-line bg-panel px-2 py-1.5 text-sm"
            >
              {INSTRUMENTS.map((i) => (
                <option key={i.symbol} value={i.symbol}>
                  {i.symbol} ({i.mirrors})
                </option>
              ))}
            </select>
          </div>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted">
              Fuso das datas sem fuso (MetaTrader: o do servidor da corretora)
            </span>
            <input
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
              list="tz-list"
              className="rounded border border-line bg-panel px-2 py-1.5 text-sm"
            />
            <datalist id="tz-list">
              {[
                'America/Sao_Paulo',
                'America/New_York',
                'Europe/Lisbon',
                'Europe/London',
                'Europe/Athens',
                'UTC',
              ].map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
          </label>
        </div>
        <label
          className={`inline-block cursor-pointer rounded border border-line px-3 py-1.5 text-xs hover:bg-raised ${busy ? 'opacity-40' : ''}`}
        >
          {busy ? 'Importando…' : 'Escolher arquivo CSV'}
          <input
            ref={file}
            type="file"
            accept=".csv,.txt,text/csv"
            className="sr-only"
            disabled={busy}
            onChange={(e) => void importFile(e.target.files?.[0])}
          />
        </label>
        {report && (report.errors.length > 0 || report.warnings.length > 0) && (
          <ul className="space-y-0.5 text-xs" role="status">
            {report.errors.map((e) => (
              <li key={e} className="text-down">
                {e}
              </li>
            ))}
            {report.warnings.map((w) => (
              <li key={w} className="text-warn">
                {w}
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </div>
  );
}
