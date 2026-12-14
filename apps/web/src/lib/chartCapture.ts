import { uploadScreenshot } from './api';

let capture: (() => string | null) | null = null;

/** O gráfico registra aqui como tirar uma imagem de si mesmo (PNG em data URL). */
export function registerChartCapture(fn: (() => string | null) | null) {
  capture = fn;
}

const sent = new Set<string>();

/**
 * Screenshot automático do gráfico para o diário (entrada e saída de cada trade).
 * Espera um instante para o marcador da execução aparecer. Falhas não atrapalham a operação.
 */
export function captureForJournal(sessionId: string, tradeId: string, kind: 'entry' | 'exit') {
  const key = `${sessionId}|${tradeId}|${kind}`;
  if (sent.has(key)) return;
  sent.add(key);
  setTimeout(() => {
    const dataUrl = capture?.();
    if (!dataUrl) return;
    void uploadScreenshot({ sessionId, tradeId, kind, dataUrl }).catch(() => {
      sent.delete(key);
    });
  }, 400);
}
