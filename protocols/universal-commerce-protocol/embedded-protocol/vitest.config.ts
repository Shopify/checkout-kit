import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    include: ['languages/typescript/test/**/*.test.ts', 'scripts/**/*.test.mjs'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['languages/typescript/src/**/*.ts'],
      exclude: ['**/*.d.ts', 'languages/typescript/src/generated/**', 'languages/typescript/src/index.ts'],
      thresholds: {
        statements: 85,
        branches: 85,
        functions: 85,
        lines: 85,
      },
    },
  },
});
