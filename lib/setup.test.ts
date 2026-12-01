import { describe, expect, it } from 'vitest';
import {
  endpointAction,
  endpointResultName,
  isBlocked,
  isOldVersion,
  missingListFields,
  requiredResults,
  type SetupResult,
} from './setup';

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
    const optional = [result('inference embedding/santa-embed', 'failed'), result('index toys', 'failed')];
    expect(isBlocked(optional, required)).toBe(false);
  });

  it('is not blocked by a skipped required resource', () => {
    expect(isBlocked([result(required[0], 'skipped')], required)).toBe(false);
  });
});

describe('endpointAction', () => {
  it('uses an endpoint that exists, whatever its ID', () => {
    expect(endpointAction('.jina-reader', true)).toBe('use');
    expect(endpointAction('santa-embed', true)).toBe('use');
  });

  it('creates a missing custom endpoint', () => {
    expect(endpointAction('santa-embed', false)).toBe('create');
  });

  it('never creates a missing preconfigured endpoint (IDs starting with a dot are managed by Elastic)', () => {
    expect(endpointAction('.does-not-exist', false)).toBe('missing_preconfigured');
  });
});

describe('endpointResultName', () => {
  it('names the check by kind and ID', () => {
    expect(endpointResultName('document_extraction', '.jina-reader')).toBe(
      'inference document_extraction/.jina-reader',
    );
    expect(endpointResultName('embedding', 'santa-embed')).toBe('inference embedding/santa-embed');
  });
});

describe('requiredResults', () => {
  it('requires the OCR endpoint, the embedding endpoint and the lists index', () => {
    expect(requiredResults('.jina-reader', '.jina-embeddings-v5-text-small', 'christmas-lists')).toEqual([
      'inference document_extraction/.jina-reader',
      'inference embedding/.jina-embeddings-v5-text-small',
      'index christmas-lists',
    ]);
  });

  it('blocks the run when the embedding endpoint failed, because the lists index depends on it', () => {
    const req = requiredResults('.jina-reader', '.does-not-exist', 'christmas-lists');
    const failed = [result(endpointResultName('embedding', '.does-not-exist'), 'failed')];
    expect(isBlocked(failed, req)).toBe(true);
  });

  it('blocks the run when the lists index could not be created for want of the endpoint', () => {
    const req = requiredResults('.jina-reader', 'e', 'christmas-lists');
    expect(isBlocked([result('index christmas-lists', 'failed')], req)).toBe(true);
  });

  it('does not block on the toys index alone', () => {
    const req = requiredResults('.jina-reader', 'e', 'christmas-lists');
    expect(isBlocked([result('index toys', 'failed')], req)).toBe(false);
  });
});

describe('missingListFields', () => {
  const mapping = (index: string, props: object) => ({ [index]: { mappings: { properties: props } } });

  it('finds nothing missing when both fields are mapped', () => {
    expect(missingListFields(mapping('christmas-lists', { confirmed_at: {}, ocr_semantic: {}, status: {} }))).toEqual(
      [],
    );
  });

  it('names the one that is missing', () => {
    expect(missingListFields(mapping('christmas-lists', { ocr_semantic: {} }))).toEqual(['confirmed_at']);
    expect(missingListFields(mapping('christmas-lists', { confirmed_at: {} }))).toEqual(['ocr_semantic']);
  });

  it('names both for an index created before the confirm step', () => {
    expect(missingListFields(mapping('christmas-lists', { status: {}, ocr_markdown: {} }))).toEqual([
      'confirmed_at',
      'ocr_semantic',
    ]);
  });

  it.each([
    ['an empty response', {}],
    ['null', null],
    ['undefined', undefined],
    ['an index with no mappings', { 'christmas-lists': {} }],
    ['an index with no properties', { 'christmas-lists': { mappings: {} } }],
  ])('treats %s as having neither field, or nothing to check', (_why, response) => {
    // No index entry means nothing to warn about; an index entry without properties lacks both fields.
    const expected = response && Object.keys(response).length > 0 ? ['confirmed_at', 'ocr_semantic'] : [];
    expect(missingListFields(response)).toEqual(expected);
  });

  it('reports a field missing from any of several indices (an alias can match more than one)', () => {
    const response = {
      ...mapping('lists-a', { confirmed_at: {}, ocr_semantic: {} }),
      ...mapping('lists-b', { confirmed_at: {} }),
    };
    expect(missingListFields(response)).toEqual(['ocr_semantic']);
  });

  it('returns the fields in a stable order', () => {
    const response = { ...mapping('a', { confirmed_at: {} }), ...mapping('b', { ocr_semantic: {} }) };
    expect(missingListFields(response)).toEqual(['confirmed_at', 'ocr_semantic']);
  });

  it('is only a warning: a skipped older-mapping result can never block the run', () => {
    const required = requiredResults('.jina-reader', 'e', 'christmas-lists');
    const warning = result('index christmas-lists (older mapping)', 'skipped');
    expect(isBlocked([result('connection', 'ok'), warning], required)).toBe(false);
    // Even a failed result with that name is not a required resource, because required names are exact.
    expect(isBlocked([result('index christmas-lists (older mapping)', 'failed')], required)).toBe(false);
  });
});
