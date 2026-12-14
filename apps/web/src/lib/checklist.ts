import { create } from 'zustand';
import type { Checklist } from '@yestrading/shared';
import type { EntryContext } from '@yestrading/coach';

interface ChecklistState {
  /** Contexto da entrada em revisão (sem o checklist, que o usuário preenche). */
  ctx: Omit<EntryContext, 'checklist'> | null;
  summary: string;
  /** Incrementa a cada pedido: reinicia o formulário. */
  seq: number;
  resolve: ((c: Checklist | null) => void) | null;
}

export const useChecklistDialog = create<ChecklistState>(() => ({
  ctx: null,
  summary: '',
  seq: 0,
  resolve: null,
}));

/** Abre o checklist pré-trade. Resolve com o checklist preenchido, ou null se o usuário desistir. */
export function askChecklist(
  ctx: Omit<EntryContext, 'checklist'>,
  summary: string,
): Promise<Checklist | null> {
  return new Promise((resolve) => {
    useChecklistDialog.getState().resolve?.(null);
    useChecklistDialog.setState((s) => ({ ctx, summary, resolve, seq: s.seq + 1 }));
  });
}

export function answerChecklist(c: Checklist | null) {
  const { resolve } = useChecklistDialog.getState();
  useChecklistDialog.setState({ ctx: null, summary: '', resolve: null });
  resolve?.(c);
}
