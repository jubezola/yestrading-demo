import { createHash, randomBytes } from 'node:crypto';
import { argon2Verify, argon2id } from 'hash-wasm';
import { z } from 'zod';

/**
 * Autenticação local. argon2id via hash-wasm (WASM: sem build tools no Windows), parâmetros
 * da OWASP (19 MiB, 2 iterações, paralelismo 1). O token de sessão vai num cookie httpOnly;
 * o banco guarda só o SHA-256 dele.
 */
export const SESSION_COOKIE = 'yes_sid';
export const SESSION_TTL_MS = 30 * 24 * 3600_000;

export async function hashPassword(password: string): Promise<string> {
  return argon2id({
    password,
    salt: randomBytes(16),
    parallelism: 1,
    iterations: 2,
    memorySize: 19_456,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const credentialsSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9._-]{3,30}$/,
      'Use de 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.',
    ),
  password: z.string().min(8, 'A senha precisa de pelo menos 8 caracteres.').max(200),
});

/** E-mail normalizado (minúsculas, sem espaços). */
export const emailSchema = z
  .string({ message: 'Informe o e-mail.' })
  .trim()
  .toLowerCase()
  .max(200)
  .pipe(z.email('E-mail inválido.'));

export const registerSchema = credentialsSchema.extend({
  name: z.string().trim().min(1).max(40),
  role: z.enum(['aluno', 'mentor']).default('aluno'),
});

/** O servidor exige login? Sim no modo LAN (escuta fora do loopback) ou com YES_AUTH=1. */
export function authRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.YES_AUTH === '1') return true;
  if (env.YES_AUTH === '0') return false;
  const host = env.HOST ?? '127.0.0.1';
  return !['127.0.0.1', 'localhost', '::1'].includes(host);
}
