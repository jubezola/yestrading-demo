/** Hash inteiro de 32 bits (finalizador estilo murmur3/splitmix). Determinístico e portátil. */
export function mix32(x: number): number {
  let h = x | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Uniforme em [0,1) derivado de uma lista de inteiros. */
export function hashUniform(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) h = mix32(h ^ mix32(x));
  return h / 4294967296;
}

/** Normal padrão derivada de inteiros (Box–Muller sobre dois hashes). */
export function hashNormal(...xs: number[]): number {
  const u = Math.max(hashUniform(...xs, 1), 1e-12);
  const v = hashUniform(...xs, 2);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
