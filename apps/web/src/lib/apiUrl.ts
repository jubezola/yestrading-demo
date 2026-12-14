import { useEffect, useState } from 'react';
import { BROWSER_BACKEND } from './env';

/**
 * URL de um recurso da API para `<img>`/`<a>`. Com o servidor no navegador, esses pedidos não
 * passam pelo `fetch` interceptado: o recurso é lido por `fetch` e vira uma URL `blob:`.
 */
export function useApiUrl(url: string): string | null {
  const [blob, setBlob] = useState<{ url: string; src: string } | null>(null);
  useEffect(() => {
    if (!BROWSER_BACKEND) return;
    let alive = true;
    let made: string | null = null;
    void fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !alive) return;
        made = URL.createObjectURL(b);
        setBlob({ url: made, src: url });
      });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  if (!BROWSER_BACKEND) return url;
  return blob?.src === url ? blob.url : null;
}

/** Baixa um arquivo da API (no modo navegador, o link direto não chega ao servidor da página). */
export async function downloadApi(url: string, filename: string): Promise<void> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Erro ${r.status}`);
  const href = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
