import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['lib/**/*.ts', 'app/api/**/*.ts', 'components/**/*.tsx'],
      exclude: ['**/*.test.{ts,tsx}', 'tests/**'],
      thresholds: {
        'lib/**': { lines: 90, functions: 90, branches: 80, statements: 90 },
        'app/api/**': { lines: 80, functions: 80, branches: 75, statements: 80 },
        'components/**': { lines: 80, functions: 80, branches: 75, statements: 80 },
      },
    },
  },
});
