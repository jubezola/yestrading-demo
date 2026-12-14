/**
 * Servidor do YeStrading rodando dentro do navegador: as mesmas rotas, relógio de mercado,
 * diário, coach por regras e treino, com o banco (PGlite) no IndexedDB do próprio navegador.
 * O front conversa com ele por `fetch('/api/...')` interceptado e por um WebSocket falso.
 */
import './globals';
import { loadFiles } from './shims/fs';
import type { BrowserApp, ServerSocket } from './shims/fastify';

export type BackendStart =
  { ok: true } | { ok: false; reason: 'other_tab' | 'error'; message: string };

let app: BrowserApp | null = null;

/** WebSocket do lado do front, ligado ao servidor da própria página. */
class LocalWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  private server: ServerSocket | null = null;
  /** Mensagens que o servidor manda antes do `open` (hello, estado inicial). */
  private early: string[] = [];

  constructor(url: string) {
    const path = new URL(url, location.origin).pathname;
    void app!
      .connect(path, (data) => {
        if (this.readyState === 0) this.early.push(data);
        else if (this.readyState === 1) this.onmessage?.(new MessageEvent('message', { data }));
      })
      .then((s) => {
        if (typeof s === 'number') {
          this.readyState = 3;
          this.onerror?.(new Event('error'));
          this.onclose?.(new CloseEvent('close', { code: 1008 }));
          return;
        }
        if (this.readyState !== 0) return s.close();
        this.server = s;
        this.readyState = 1;
        this.onopen?.(new Event('open'));
        for (const data of this.early.splice(0))
          this.onmessage?.(new MessageEvent('message', { data }));
      });
  }
  send(data: string) {
    if (this.readyState !== 1 || !this.server) return;
    const s = this.server;
    queueMicrotask(() => s.emit('message', data));
  }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.server?.close();
    this.onclose?.(new CloseEvent('close', { code: 1000 }));
  }
}

/** Sobe o servidor na página. Só uma aba por vez é dona do banco. */
export async function startBrowserBackend(): Promise<BackendStart> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks) {
    const got = await new Promise<boolean>((ok) => {
      void locks.request('yestrading-servidor', { ifAvailable: true }, (lock) => {
        ok(!!lock);
        // segura o lock enquanto a aba existir
        return lock ? new Promise(() => undefined) : undefined;
      });
    });
    if (!got)
      return {
        ok: false,
        reason: 'other_tab',
        message: 'O YeStrading já está aberto em outra aba. Feche a outra aba e recarregue esta.',
      };
  }
  try {
    await loadFiles();
    const { buildApp } = await import('../app');
    app = (await buildApp({
      dbUrl: 'yestrading',
      dataDir: '/data',
      auth: false,
      checkHost: false,
      saas: null,
      mailer: null,
      billing: null,
      serveWeb: false,
      logger: false,
    })) as unknown as BrowserApp;
  } catch (e) {
    console.error(e);
    return {
      ok: false,
      reason: 'error',
      message: `Falha ao abrir o banco local: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const u = new URL(req.url);
    if (u.origin === location.origin && u.pathname.startsWith('/api/')) return app!.inject(req);
    return nativeFetch(input, init);
  };
  (window as unknown as { WebSocket: unknown }).WebSocket = LocalWebSocket;
  return { ok: true };
}
