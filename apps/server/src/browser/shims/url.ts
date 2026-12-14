export const fileURLToPath = (u: string | URL): string => {
  try {
    return new URL(String(u)).pathname || '/';
  } catch {
    return '/';
  }
};
export const pathToFileURL = (p: string) => new URL(`file://${p}`);
export default { fileURLToPath, pathToFileURL };
