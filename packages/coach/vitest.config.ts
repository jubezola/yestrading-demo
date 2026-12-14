import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'coach', include: ['src/**/*.test.ts'] } });
