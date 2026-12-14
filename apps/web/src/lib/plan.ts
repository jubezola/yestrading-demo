import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_PLAN, type TradingPlan } from '@yestrading/shared';
import { fetchPlan, savePlan } from './api';
import { STATIC_PREVIEW } from './env';

/** Plano de trading: fonte do risco por trade, dos limites e das regras de disciplina. */
export function usePlan(): {
  plan: TradingPlan;
  save: (p: TradingPlan) => Promise<TradingPlan>;
  loading: boolean;
  error: boolean;
} {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['plan'],
    queryFn: fetchPlan,
    staleTime: Infinity,
    enabled: !STATIC_PREVIEW,
  });
  return {
    plan: q.data ?? DEFAULT_PLAN,
    loading: q.isPending,
    error: q.isError,
    save: async (p) => {
      const saved = await savePlan(p);
      qc.setQueryData(['plan'], saved);
      return saved;
    },
  };
}
