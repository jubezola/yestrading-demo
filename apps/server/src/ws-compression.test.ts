import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';
import { buildApp } from './app';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function firstMessage(wsCompression?: boolean) {
  app = await buildApp({
    dbUrl: ':memory:',
    startClock: false,
    dataDir: join(tmpdir(), 'yes-test-wsc'),
    ...(wsCompression === undefined ? {} : { wsCompression }),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { perMessageDeflate: true });
  // parâmetros negociados (ws.extensions só traz os nomes)
  let ext = '';
  ws.once('upgrade', (res) => (ext = String(res.headers['sec-websocket-extensions'] ?? '')));
  const msg = await new Promise<{ type: string }>((resolve, reject) => {
    ws.once('message', (d) => resolve(JSON.parse(String(d))));
    ws.once('error', reject);
  });
  ws.close();
  return { msg, ext };
}

describe('compressão do WebSocket', () => {
  it('desligada por padrão', async () => {
    const { msg, ext } = await firstMessage();
    expect(msg.type).toBe('hello');
    expect(ext).toBe('');
  });

  it('opcional: negocia permessage-deflate com janela pequena e entrega as mensagens', async () => {
    const { msg, ext } = await firstMessage(true);
    expect(msg.type).toBe('hello');
    expect(ext).toContain('permessage-deflate');
    expect(ext).toContain('server_max_window_bits=12');
  });
});
