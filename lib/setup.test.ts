import { describe, expect, it } from 'vitest';
import { isBlocked, isOldVersion, type SetupResult } from './setup';

describe('isOldVersion', () => {
  it.each([
    ['8.15.0', true],
    ['9.5.9', true],
    ['9.6.0', false],
    ['9.7.0', false],
    ['10.0.0', false],
  ])('%s -> old=%s', (version, old) => {
    expect(isOldVersion(version, 'default')).toBe(old);
  });

  it('treats serverless as current whatever its version number says', () => {
    expect(isOldVersion('8.11.0', 'serverless')).toBe(false);
  });

  it('checks the version when the build flavor is unknown', () => {
    expect(isOldVersion('9.1.0')).toBe(true);
  });
});

const required = ['inference document_extraction/jina-ocr', 'index christmas-lists'];
const result = (name: string, status: SetupResult['status']): SetupResult => ({ name, status });

describe('isBlocked', () => {
  it('is not blocked when everything worked', () => {
    expect(isBlocked([result('connection', 'ok'), result(required[0], 'created')], required)).toBe(false);
  });

  it('is blocked when a required resource failed', () => {
    expect(isBlocked([result(required[0], 'failed')], required)).toBe(true);
    expect(isBlocked([result(required[1], 'failed')], required)).toBe(true);
  });

  it('is blocked when the connection failed', () => {
    expect(isBlocked([result('connection', 'failed')], required)).toBe(true);
  });

  it('is not blocked by an optional resource failing (the toys index and embedding endpoint)', () => {
    const optional = [result('inference text_embedding/santa-embed', 'failed'), result('index toys', 'failed')];
    expect(isBlocked(optional, required)).toBe(false);
  });

  it('is not blocked by a skipped required resource', () => {
    expect(isBlocked([result(required[0], 'skipped')], required)).toBe(false);
  });
});
