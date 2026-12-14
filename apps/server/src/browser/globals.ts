/**
 * Globais do Node que o servidor usa, para ele rodar dentro do navegador (modo sem servidor).
 * Importado antes de qualquer módulo do servidor.
 */
import { BufferShim } from './shims/buffer';

const g = globalThis as unknown as Record<string, unknown>;
g.process ??= { env: { LLM_PROVIDER: 'rules' }, platform: 'browser', versions: {}, cwd: () => '/' };
g.Buffer ??= BufferShim;
