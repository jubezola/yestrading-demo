/** Resultado de subir o servidor dentro da página (build sem servidor). */
export type BackendStart =
  { ok: true } | { ok: false; reason: 'other_tab' | 'error'; message: string };
