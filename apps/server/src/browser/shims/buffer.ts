/** Buffer mínimo: só o que o servidor usa (base64 de screenshots, hex/base64url de bytes). */
export class BrowserBuffer extends Uint8Array {
  readUInt32BE(offset = 0): number {
    return new DataView(this.buffer, this.byteOffset, this.byteLength).getUint32(offset, false);
  }
  override toString(enc?: string): string {
    if (enc === 'hex') return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('');
    if (enc === 'base64' || enc === 'base64url') {
      let s = '';
      for (const b of this) s += String.fromCharCode(b);
      const b64 = btoa(s);
      return enc === 'base64'
        ? b64
        : b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    return new TextDecoder().decode(this);
  }
}

function from(data: string | ArrayLike<number>, enc?: string): BrowserBuffer {
  if (typeof data !== 'string') return new BrowserBuffer(Array.from(data));
  if (enc === 'base64' || enc === 'base64url') {
    const s = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new BrowserBuffer(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new BrowserBuffer(new TextEncoder().encode(data));
}

/** O `Buffer` global que o servidor enxerga no navegador. */
export const BufferShim = {
  from,
  isBuffer: (v: unknown): v is Uint8Array => v instanceof Uint8Array,
  byteLength: (s: string) => new TextEncoder().encode(s).length,
};
