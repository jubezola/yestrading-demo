/** Servidor do navegador (`apps/server/src/browser`), empacotado só no build sem servidor. */
declare module '@yestrading/server/browser' {
  export function startBrowserBackend(): Promise<
    { ok: true } | { ok: false; reason: 'other_tab' | 'error'; message: string }
  >;
}
