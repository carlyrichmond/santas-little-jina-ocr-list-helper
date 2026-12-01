import Module, { createRequire } from 'node:module';
import { defineConfig, globalIgnores } from 'eslint/config';

// typescript-eslint doesn't support TypeScript 7 yet (https://github.com/typescript-eslint/typescript-eslint/issues/10940),
// so lint tooling gets the TS 6 API via the `typescript-6` alias while `next build` keeps using TS 7.
// Careful: both packages declare a `tsc` binary and the alias wins, so `npx tsc` runs TS 6, not TS 7. Use
// `npm run typecheck`, which runs the TS 7 compiler explicitly.
// Remove this shim, the alias and the `typecheck` workaround once typescript-eslint supports TS >= 7.1.
const require = createRequire(import.meta.url);
const ts6 = require.resolve('typescript-6');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === 'typescript' ? ts6 : resolve.call(this, request, ...rest);
};

const { default: nextVitals } = await import('eslint-config-next/core-web-vitals');
const { default: nextTs } = await import('eslint-config-next/typescript');

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    '.next-e2e/**',
    '.next-live/**',
    'playwright-report/**',
    'test-results/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'node_modules/**',
    'coverage/**',
  ]),
]);
