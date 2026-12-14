/** `import.meta.glob` do Vite (o servidor do navegador é empacotado pelo build do front). */
interface ImportMeta {
  glob(
    pattern: string,
    opts: { query: string; import: string; eager: true },
  ): Record<string, unknown>;
}
