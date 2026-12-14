/**
 * RNG determinístico (sfc32) com seed derivada de texto ("código do dia").
 * Mesma seed => mesma sequência, em qualquer máquina ou plataforma (só aritmética inteira de 32 bits).
 */
export type RngState = [number, number, number, number];

export interface Rng {
  /** Uniforme em [0, 1). */
  next(): number;
  /** Normal padrão N(0,1) (Box–Muller). */
  normal(): number;
  /** Inteiro uniforme em [min, max]. */
  int(min: number, max: number): number;
  /** Estado serializável para retomar a sequência (não inclui o par pendente da normal). */
  state(): RngState;
}

/** Hash cyrb128: texto -> 4 palavras de 32 bits. */
export function hashSeed(text: string): RngState {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createRng(seed: string | RngState): Rng {
  const fromText = typeof seed === 'string';
  let [a, b, c, d] = fromText ? hashSeed(seed) : seed;
  let spare: number | null = null;

  const next = (): number => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };

  // aquece o gerador para descorrelacionar seeds parecidas (só ao criar a partir de texto)
  if (fromText) for (let i = 0; i < 15; i++) next();

  return {
    next,
    normal() {
      if (spare !== null) {
        const s = spare;
        spare = null;
        return s;
      }
      let u = 0;
      while (u === 0) u = next();
      const v = next();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    },
    int(min, max) {
      if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
        throw new RangeError(`intervalo inválido [${min}, ${max}]`);
      }
      return min + Math.floor(next() * (max - min + 1));
    },
    state: () => [a >>> 0, b >>> 0, c >>> 0, d >>> 0],
  };
}
