/**
 * Build sem servidor (Vercel): o servidor inteiro roda dentro da página, com o banco no
 * IndexedDB do navegador. Ativado com VITE_BROWSER_BACKEND=1 no build.
 */
export const BROWSER_BACKEND = import.meta.env.VITE_BROWSER_BACKEND === '1';

/** Prévia antiga só da interface (sem servidor e sem pregão). Mantida desligada. */
export const STATIC_PREVIEW = import.meta.env.VITE_STATIC_PREVIEW === '1';
