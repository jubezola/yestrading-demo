/** path mínimo (barras normais) para o servidor rodar no navegador. */
const norm = (p: string) => {
  const out: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
};
export const join = (...parts: string[]) => norm(parts.join('/'));
export const resolve = (...parts: string[]) => {
  let acc = '';
  for (const p of parts) acc = p.startsWith('/') || /^[a-z]:/i.test(p) ? p : `${acc}/${p}`;
  return norm(acc);
};
export const dirname = (p: string) => {
  const n = norm(p);
  return n.slice(0, n.lastIndexOf('/')) || '/';
};
export const basename = (p: string) => norm(p).split('/').pop() ?? '';
export const sep = '/';
export default { join, resolve, dirname, basename, sep };
