/**
 * Sistema de arquivos do servidor no navegador: um mapa em memória gravado no IndexedDB
 * (screenshots do diário). `loadFiles()` carrega tudo antes do servidor subir.
 */
const files = new Map<string, Uint8Array>();
const DB = 'yestrading-files';
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('f');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  return dbp;
}

export async function loadFiles(): Promise<void> {
  const db = await open();
  await new Promise<void>((ok, fail) => {
    const tx = db.transaction('f', 'readonly');
    const req = tx.objectStore('f').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return ok();
      files.set(String(c.key), c.value as Uint8Array);
      c.continue();
    };
    req.onerror = () => fail(req.error);
  });
}

async function persist(path: string, data: Uint8Array | null): Promise<void> {
  const db = await open();
  await new Promise<void>((ok, fail) => {
    const tx = db.transaction('f', 'readwrite');
    if (data) tx.objectStore('f').put(data, path);
    else tx.objectStore('f').delete(path);
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
}

export const existsSync = (p: string) =>
  files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`));
export const mkdirSync = () => undefined;

export async function readFile(p: string): Promise<Uint8Array> {
  const f = files.get(p);
  if (!f) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  return f;
}
export async function writeFile(p: string, data: Uint8Array | string): Promise<void> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  files.set(p, bytes);
  await persist(p, bytes);
}
export async function rm(p: string): Promise<void> {
  for (const k of [...files.keys()])
    if (k === p || k.startsWith(`${p}/`)) {
      files.delete(k);
      await persist(k, null);
    }
}
export const unlink = rm;
export const mkdir = async () => undefined;

export const promises = { readFile, writeFile, mkdir, rm, unlink };
export default { existsSync, mkdirSync, promises };
