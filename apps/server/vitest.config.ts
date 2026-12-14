import { defineProject } from 'vitest/config';

/**
 * `pnpm test:pg` (`--mode pg`) roda a mesma suíte do servidor no Postgres embutido (PGlite).
 * O boot dele é mais lento, por isso os tempos limite maiores.
 */
export default defineProject(({ mode }) => {
  const pg = mode === 'pg' || process.env.YES_TEST_PG === '1';
  return {
    test: {
      name: 'server',
      include: ['src/**/*.test.ts'],
      ...(pg ? { env: { YES_TEST_PG: '1' }, testTimeout: 30_000, hookTimeout: 30_000 } : {}),
    },
  };
});
