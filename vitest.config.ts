import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
      'packages/*/tests/**/*.test.ts',
      'packages/engine/*/tests/**/*.test.ts',
      'tools/*/tests/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      include: [
        'packages/*/src/**/*.ts',
        'packages/engine/*/src/**/*.ts',
        'apps/platform/src/**/*.ts',
      ],
      exclude: ['**/*.d.ts', '**/*.svelte.ts', '**/tests/**'],
    },
  },
});
