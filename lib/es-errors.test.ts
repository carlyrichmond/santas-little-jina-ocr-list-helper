import { errors } from '@elastic/elasticsearch';
import { describe, expect, it } from 'vitest';
import { errorMessage, isNotFound } from './es-errors';

function esError(statusCode: number, body: unknown = {}, message = 'es failed') {
  const e = new errors.ResponseError({ statusCode, body, headers: {}, warnings: null, meta: {} as never } as never);
  e.message = message;
  return e;
}

describe('isNotFound', () => {
  it('is true for a 404 response', () => {
    expect(isNotFound(esError(404))).toBe(true);
  });

  it('is false for other statuses, including other 4xx', () => {
    for (const status of [200, 400, 403, 409, 500]) expect(isNotFound(esError(status)), String(status)).toBe(false);
  });

  it('is false for things that are not errors with a status', () => {
    for (const value of [new Error('404'), 'not found', 404, null, undefined, {}, { statusCode: '404' }]) {
      expect(isNotFound(value), String(value)).toBe(false);
    }
  });

  it('recognises any object carrying a 404 statusCode, so a mock or a wrapped error still counts', () => {
    expect(isNotFound({ statusCode: 404 })).toBe(true);
  });
});

describe('errorMessage', () => {
  it('prefers the root cause of an Elasticsearch error over the generic reason', () => {
    const e = esError(400, { error: { reason: 'top-level reason', caused_by: { reason: 'the real cause' } } });
    expect(errorMessage(e)).toBe('the real cause');
  });

  it('falls back to the top-level reason, then to the error message', () => {
    expect(errorMessage(esError(400, { error: { reason: 'top-level reason' } }))).toBe('top-level reason');
    expect(errorMessage(esError(400, {}, 'plain message'))).toBe('plain message');
    expect(errorMessage(esError(400, undefined, 'no body'))).toBe('no body');
  });

  it('uses the message of an ordinary Error', () => {
    expect(errorMessage(new TypeError('boom'))).toBe('boom');
  });

  it('turns anything else into a string rather than throwing', () => {
    expect(errorMessage('just a string')).toBe('just a string');
    expect(errorMessage(42)).toBe('42');
    expect(errorMessage(null)).toBe('null');
    expect(errorMessage(undefined)).toBe('undefined');
  });
});
