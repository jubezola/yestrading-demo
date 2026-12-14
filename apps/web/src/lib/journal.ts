import { useQuery } from '@tanstack/react-query';
import {
  EMOTION_LABELS,
  PLAYBOOK,
  VENUES,
  VIOLATION_LABELS,
  type JournalRecord,
  type VenueId,
} from '@yestrading/shared';
import { fetchAccounts, fetchJournal } from './api';
import { getLocale } from './i18n';
import { STATIC_PREVIEW } from './env';

export function useAccounts() {
  return useQuery({ queryKey: ['accounts'], queryFn: fetchAccounts });
}

export function useJournal(accountId?: string) {
  return useQuery({
    queryKey: ['journal', accountId ?? 'all'],
    queryFn: () => fetchJournal(accountId),
    enabled: !STATIC_PREVIEW,
  });
}

export function setupName(id: string | null): string {
  return PLAYBOOK.find((s) => s.id === id)?.name ?? 'Sem setup';
}

/** Data e hora no fuso da bolsa do trade. */
export function exchangeDateTime(r: Pick<JournalRecord, 'openAt' | 'venueId'>): string {
  const tz = VENUES[r.venueId as VenueId]?.timeZone ?? 'Europe/Lisbon';
  return new Intl.DateTimeFormat(getLocale(), {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(r.openAt));
}

function csvCell(v: unknown): string {
  const s =
    v === null || v === undefined
      ? ''
      : typeof v === 'number'
        ? v.toLocaleString(getLocale(), { useGrouping: false, maximumFractionDigits: 6 })
        : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV do diário (separador ";" e BOM UTF-8: abre direto no Excel em português). */
export function journalCsv(rows: readonly JournalRecord[]): string {
  const header = [
    'Data/hora (bolsa)',
    'Sessão',
    'Trade',
    'Código do dia',
    'Instrumento',
    'Lado',
    'Setup',
    'Motivo',
    'Confiança',
    'Estado emocional',
    'Qtd',
    'Entrada',
    'Stop inicial',
    'Alvo inicial',
    'Saída',
    'Saída por',
    'Duração (s)',
    'Moeda da conta',
    'Bruto',
    'Custos',
    'Líquido',
    'Risco',
    'R',
    'MAE (R)',
    'MFE (R)',
    'Seguiu o plano',
    'Violações',
    'Lição',
  ];
  const minor = (x: number | null) => (x === null ? null : x / 100);
  const lines = rows.map((r) =>
    [
      exchangeDateTime(r),
      r.sessionId,
      r.tradeId,
      r.seed,
      r.symbol,
      r.direction === 'long' ? 'Compra' : 'Venda',
      setupName(r.setupId),
      r.reason,
      r.confidence,
      r.emotion ? EMOTION_LABELS[r.emotion] : null,
      r.entryQty,
      r.avgEntry,
      r.initialStop,
      r.initialTarget,
      r.avgExit,
      r.closeReason,
      r.durationSec,
      r.accountCurrency,
      minor(r.grossAccountMinor),
      minor(r.costsAccountMinor),
      minor(r.netAccountMinor),
      minor(r.riskAccountMinor),
      r.r,
      r.maeR,
      r.mfeR,
      r.adherent ? 'Sim' : 'Não',
      r.violations.map((v) => VIOLATION_LABELS[v]).join(' | '),
      r.lesson,
    ]
      .map(csvCell)
      .join(';'),
  );
  return '﻿' + [header.join(';'), ...lines].join('\r\n');
}

export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
