/**
 * Fastify mínimo para o servidor rodar no navegador: mesmas rotas e hooks de `app.ts`, chamadas
 * por `fetch` interceptado (`/api/...`) e por um WebSocket falso (`/ws`) em vez de HTTP de verdade.
 */
type Handler = (req: BrowserRequest, reply: BrowserReply) => unknown;
type WsHandler = (socket: ServerSocket, req: BrowserRequest) => void;
type Hook = (req: BrowserRequest, reply: BrowserReply, payload?: unknown) => unknown;

interface RouteOpts {
  websocket?: boolean;
  preValidation?: Hook;
  [k: string]: unknown;
}
interface Route {
  method: string;
  parts: string[];
  opts: RouteOpts;
  handler: Handler | WsHandler;
}

export interface BrowserRequest {
  method: string;
  url: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  cookies: Record<string, string>;
  protocol: string;
  ip: string;
  userId: string;
  [k: string]: unknown;
}

/** Resposta crua (streaming NDJSON do coach). */
class RawResponse {
  status = 200;
  headers: Record<string, string> = {};
  writableEnded = false;
  private listeners: Record<string, (() => void)[]> = {};
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  readonly stream = new ReadableStream<Uint8Array>({
    start: (c) => {
      this.ctrl = c;
    },
    cancel: () => this.emit('close'),
  });
  ready!: (r: RawResponse) => void;
  writeHead(status: number, headers: Record<string, string> = {}) {
    this.status = status;
    Object.assign(this.headers, headers);
    this.ready(this);
  }
  write(chunk: string | Uint8Array) {
    if (this.writableEnded) return false;
    this.ctrl.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    return true;
  }
  end(chunk?: string | Uint8Array) {
    if (chunk) this.write(chunk);
    if (this.writableEnded) return;
    this.writableEnded = true;
    this.ctrl.close();
    this.emit('close');
  }
  on(ev: string, fn: () => void) {
    (this.listeners[ev] ??= []).push(fn);
    return this;
  }
  private emit(ev: string) {
    for (const fn of this.listeners[ev] ?? []) fn();
  }
}

export class BrowserReply {
  statusCode = 200;
  sent = false;
  hijacked = false;
  headersOut: Record<string, string> = {};
  payload: unknown;
  readonly raw = new RawResponse();
  code(n: number) {
    this.statusCode = n;
    return this;
  }
  status(n: number) {
    return this.code(n);
  }
  header(k: string, v: string) {
    this.headersOut[k.toLowerCase()] = String(v);
    return this;
  }
  type(t: string) {
    return this.header('content-type', t);
  }
  send(payload?: unknown) {
    this.sent = true;
    this.payload = payload;
    return this;
  }
  setCookie() {
    return this;
  }
  clearCookie() {
    return this;
  }
  hijack() {
    this.hijacked = true;
    return this;
  }
}

/** Lado servidor do WebSocket falso (a API do `ws` que `app.ts` usa). */
export class ServerSocket {
  readonly OPEN = 1;
  readyState = 1;
  private handlers: Record<string, ((data?: unknown) => void)[]> = {};
  constructor(private toClient: (data: string) => void) {}
  send(data: string) {
    if (this.readyState === 1) queueMicrotask(() => this.toClient(data));
  }
  on(ev: 'message' | 'close', fn: (data?: unknown) => void) {
    (this.handlers[ev] ??= []).push(fn);
  }
  emit(ev: 'message' | 'close', data?: unknown) {
    for (const fn of this.handlers[ev] ?? []) fn(data);
  }
  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.emit('close');
  }
}

const split = (p: string) => p.split('/').filter(Boolean);

export class BrowserApp {
  private routes: Route[] = [];
  private hooks: Record<string, Hook[]> = {};
  readonly log = {
    error: (...a: unknown[]) => console.error('[servidor]', ...a),
    warn: (...a: unknown[]) => console.warn('[servidor]', ...a),
    info: () => undefined,
    debug: () => undefined,
  };
  [k: string]: unknown;

  decorate(name: string, v: unknown) {
    this[name] = v;
  }
  decorateRequest() {}
  addContentTypeParser() {}
  addHook(name: string, fn: Hook) {
    (this.hooks[name] ??= []).push(fn);
  }
  async register(plugin: (app: BrowserApp, opts?: unknown) => unknown, opts?: unknown) {
    await plugin(this, opts);
  }
  private add(method: string, path: string, a: RouteOpts | Handler, b?: Handler | WsHandler) {
    const opts = typeof a === 'function' ? {} : a;
    const handler = (typeof a === 'function' ? a : b)!;
    this.routes.push({ method, parts: split(path), opts, handler });
  }
  get(p: string, a: RouteOpts | Handler, b?: Handler | WsHandler) {
    this.add('GET', p, a, b);
  }
  post(p: string, a: RouteOpts | Handler, b?: Handler) {
    this.add('POST', p, a, b);
  }
  put(p: string, a: RouteOpts | Handler, b?: Handler) {
    this.add('PUT', p, a, b);
  }
  patch(p: string, a: RouteOpts | Handler, b?: Handler) {
    this.add('PATCH', p, a, b);
  }
  delete(p: string, a: RouteOpts | Handler, b?: Handler) {
    this.add('DELETE', p, a, b);
  }
  async close() {
    for (const h of this.hooks.onClose ?? []) await (h as unknown as () => unknown)();
  }
  async ready() {}

  private match(method: string, path: string) {
    const parts = split(path);
    for (const r of this.routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      if (r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const want = r.parts[i]!;
        if (want.startsWith(':')) params[want.slice(1)] = decodeURIComponent(parts[i]!);
        else if (want !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  private makeRequest(method: string, url: string, headers: Record<string, string>, body: unknown) {
    const u = new URL(url, location.origin);
    const req: BrowserRequest = {
      method,
      url: u.pathname + u.search,
      params: {},
      query: Object.fromEntries(u.searchParams),
      body,
      headers: { host: location.host, ...headers },
      cookies: {},
      protocol: location.protocol.replace(':', ''),
      ip: '127.0.0.1',
      userId: '',
    };
    return { req, path: u.pathname };
  }

  private async runHooks(name: string, req: BrowserRequest, reply: BrowserReply) {
    for (const h of this.hooks[name] ?? []) {
      await h(req, reply);
      if (reply.sent) return true;
    }
    return false;
  }

  /** Atende um pedido HTTP com as rotas registradas e devolve uma `Response`. */
  async inject(request: Request): Promise<Response> {
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    const text = ['GET', 'HEAD'].includes(request.method) ? '' : await request.text();
    let body: unknown = text || undefined;
    if (text && (headers['content-type'] ?? '').includes('json')) {
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { statusCode: 400, error: 'Bad Request', message: 'JSON inválido' });
      }
    }
    const { req, path } = this.makeRequest(request.method, request.url, headers, body);
    const reply = new BrowserReply();
    const m = this.match(request.method, path);
    if (!m) return json(404, { statusCode: 404, error: 'Not Found', message: `Rota ${path}` });
    req.params = m.params;
    try {
      if (await this.runHooks('onRequest', req, reply)) return finish(reply);
      if (m.route.opts.preValidation) {
        await m.route.opts.preValidation(req, reply);
        if (reply.sent) return finish(reply);
      }
      const rawReady = new Promise<RawResponse>((ok) => (reply.raw.ready = ok));
      const done = Promise.resolve((m.route.handler as Handler)(req, reply));
      if (
        reply.hijacked ||
        (await Promise.race([done.then(() => false), rawReady.then(() => true)]))
      ) {
        const raw = await rawReady;
        void done.catch((e) => this.log.error(e));
        return new Response(raw.stream, { status: raw.status, headers: raw.headers });
      }
      const out = await done;
      if (reply.hijacked) {
        const raw = await rawReady;
        return new Response(raw.stream, { status: raw.status, headers: raw.headers });
      }
      if (!reply.sent && out !== undefined && out !== reply) reply.send(out);
      return finish(reply);
    } catch (e) {
      const err = e as { statusCode?: number; message?: string };
      const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
      if (status >= 500) this.log.error(e);
      return json(status, {
        statusCode: status,
        error: status >= 500 ? 'Internal Server Error' : 'Bad Request',
        message: err.message ?? 'erro',
      });
    }
  }

  /** Abre uma conexão no `/ws` e devolve o lado servidor do socket (ou o motivo da recusa). */
  async connect(path: string, toClient: (data: string) => void): Promise<ServerSocket | number> {
    const { req } = this.makeRequest('GET', path, {}, undefined);
    const reply = new BrowserReply();
    const m = this.match('GET', new URL(path, location.origin).pathname);
    if (!m?.route.opts.websocket) return 404;
    if (await this.runHooks('onRequest', req, reply)) return reply.statusCode;
    const socket = new ServerSocket(toClient);
    (m.route.handler as WsHandler)(socket, req);
    return socket;
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function finish(reply: BrowserReply): Response {
  const p = reply.payload;
  const h = { ...reply.headersOut };
  if (p === undefined || p === null)
    return new Response(null, { status: reply.statusCode, headers: h });
  if (p instanceof Uint8Array)
    return new Response(new Uint8Array(p), { status: reply.statusCode, headers: h });
  if (typeof p === 'string') {
    h['content-type'] ??= 'text/plain; charset=utf-8';
    return new Response(p, { status: reply.statusCode, headers: h });
  }
  h['content-type'] ??= 'application/json; charset=utf-8';
  return new Response(JSON.stringify(p), { status: reply.statusCode, headers: h });
}

export default function Fastify(): BrowserApp {
  return new BrowserApp();
}
