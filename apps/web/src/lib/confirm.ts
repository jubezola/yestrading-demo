import { create } from 'zustand';

interface ConfirmState {
  text: string | null;
  resolve: ((ok: boolean) => void) | null;
}

export const useConfirm = create<ConfirmState>(() => ({ text: null, resolve: null }));

/** Pede confirmação num diálogo da própria página (sem alert/confirm do navegador). */
export function askConfirm(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.getState().resolve?.(false);
    useConfirm.setState({ text, resolve });
  });
}

export function answerConfirm(ok: boolean) {
  const { resolve } = useConfirm.getState();
  useConfirm.setState({ text: null, resolve: null });
  resolve?.(ok);
}
