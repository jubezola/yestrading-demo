import { create } from 'zustand';

export type Theme = 'dark' | 'light';
export type Palette = 'default' | 'cb';

interface Prefs {
  theme: Theme;
  palette: Palette;
  setTheme(t: Theme): void;
  setPalette(p: Palette): void;
}

const KEY = 'yes.prefs.v1';

function load(): Pick<Prefs, 'theme' | 'palette'> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<Prefs>;
      return {
        theme: v.theme === 'light' ? 'light' : 'dark',
        palette: v.palette === 'cb' ? 'cb' : 'default',
      };
    }
  } catch {
    // armazenamento indisponível: usa o padrão
  }
  return { theme: 'dark', palette: 'default' };
}

function apply(p: Pick<Prefs, 'theme' | 'palette'>) {
  document.documentElement.dataset.theme = p.theme;
  document.documentElement.dataset.palette = p.palette;
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // sem persistência; a preferência vale só nesta aba
  }
}

const initial = load();
apply(initial);

export const usePrefs = create<Prefs>((set, get) => ({
  ...initial,
  setTheme(theme) {
    set({ theme });
    apply({ theme, palette: get().palette });
  },
  setPalette(palette) {
    set({ palette });
    apply({ theme: get().theme, palette });
  },
}));
