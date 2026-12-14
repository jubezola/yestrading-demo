import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_SETTINGS, type UserSettings } from '@yestrading/shared';
import { fetchSettings, saveSettings } from './api';
import { setSounds } from './connection';

export function useSettings(): {
  settings: UserSettings;
  save: (s: UserSettings) => Promise<UserSettings>;
  loading: boolean;
} {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: fetchSettings, staleTime: Infinity });
  const settings = q.data ?? DEFAULT_SETTINGS;
  setSounds(settings.sounds);
  return {
    settings,
    loading: q.isPending,
    save: async (s) => {
      const saved = await saveSettings(s);
      qc.setQueryData(['settings'], saved);
      return saved;
    },
  };
}
