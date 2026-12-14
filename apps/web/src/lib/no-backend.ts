import type { BackendStart } from './backend';

/** Build com servidor: o servidor do navegador não entra no pacote. */
export async function startBrowserBackend(): Promise<BackendStart> {
  return { ok: false, reason: 'error', message: 'Build sem o servidor do navegador.' };
}
