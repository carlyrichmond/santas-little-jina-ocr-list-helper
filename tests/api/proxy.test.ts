import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from '@/proxy';

const request = (headers: Record<string, string>) => new NextRequest('http://localhost:3000/api/lists', { headers });
const local = { host: 'localhost:3000', 'x-forwarded-for': '::1', 'x-forwarded-host': 'localhost:3000' };

afterEach(() => vi.unstubAllEnvs());

describe('proxy.ts', () => {
  it('runs the access rules: a local request passes with no password, and is refused with one that was not sent', () => {
    vi.stubEnv('APP_PASSWORD', '');
    expect(proxy(request(local)).headers.get('x-middleware-next')).toBe('1');
    vi.stubEnv('APP_PASSWORD', 'secret');
    expect(proxy(request(local)).status).toBe(401);
  });

  it('guards the pages and the API, including the paid OCR route and the photo, but not static assets or the manifest', () => {
    const pattern = new RegExp(`^${config.matcher[0]}$`);
    for (const guarded of [
      '/',
      '/lists/abc',
      '/api/lists',
      '/api/lists/abc',
      '/api/lists/abc/image',
      '/api/lists/abc/ocr',
    ]) {
      expect(pattern.test(guarded), guarded).toBe(true);
    }
    // Browsers fetch the manifest and icons without credentials, so these must stay open.
    for (const open of [
      '/_next/static/chunk.js',
      '/_next/image',
      '/favicon.ico',
      '/manifest.webmanifest',
      '/icon.svg',
      '/icon-maskable.svg',
      '/jina-logo.webp',
    ]) {
      expect(pattern.test(open), open).toBe(false);
    }
  });

  it('cannot be bypassed by putting an open path in the query string or a look-alike path', () => {
    const pattern = new RegExp(`^${config.matcher[0]}$`);
    for (const guarded of [
      '/api/lists?x=/manifest.webmanifest',
      '/api/lists/manifest.webmanifest/image',
      '/lists/icon.svg/x',
    ]) {
      // The matcher sees the path only. A look-alike inside a longer path is still guarded.
      expect(pattern.test(guarded.split('?')[0]), guarded).toBe(true);
    }
  });
});
