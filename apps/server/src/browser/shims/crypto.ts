import { BrowserBuffer } from './buffer';

export const randomUUID = (): string => crypto.randomUUID();

export function randomBytes(n: number): BrowserBuffer {
  const b = new BrowserBuffer(n);
  crypto.getRandomValues(b);
  return b;
}

/** Só o modo com login usa (token de sessão); o modo no navegador não tem login. */
export function createHash(): never {
  throw new Error('createHash indisponível no navegador');
}

export default { randomUUID, randomBytes, createHash };
