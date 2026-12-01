import { describe, expect, it } from 'vitest';
import { listsHref, MAX_PAGE, MAX_SEARCH_LENGTH, parseListParams } from './list-params';

describe('parseListParams', () => {
  it('defaults when there are no parameters', () => {
    expect(parseListParams({})).toEqual({ q: '', filter: 'all', page: 1 });
  });

  it('reads a search, a status and a page', () => {
    expect(parseListParams({ q: 'Emma', status: 'failed', page: '3' })).toEqual({
      q: 'Emma',
      filter: 'failed',
      page: 3,
    });
  });

  it('trims the search and caps its length', () => {
    expect(parseListParams({ q: '  Emma  ' }).q).toBe('Emma');
    expect(parseListParams({ q: 'x'.repeat(MAX_SEARCH_LENGTH + 50) }).q).toHaveLength(MAX_SEARCH_LENGTH);
  });

  it('uses the first value when a parameter is repeated', () => {
    expect(parseListParams({ q: ['a', 'b'], status: ['review', 'failed'], page: ['2', '9'] })).toEqual({
      q: 'a',
      filter: 'review',
      page: 2,
    });
    expect(parseListParams({ q: [] }).q).toBe('');
  });

  it('accepts every known filter and falls back to all for anything else', () => {
    for (const f of ['all', 'review', 'confirmed', 'failed', 'processing', 'pending']) {
      expect(parseListParams({ status: f }).filter).toBe(f);
    }
    for (const f of ['done', 'FAILED', '', '__proto__', 'toString', 'review ']) {
      expect(parseListParams({ status: f }).filter, f).toBe('all');
    }
  });

  it.each([
    ['2', 2],
    ['1', 1],
    ['0', 1],
    ['-4', 1],
    ['abc', 1],
    ['', 1],
    ['3.9', 3],
    ['7x', 7],
    ['999999', MAX_PAGE],
    [String(MAX_PAGE), MAX_PAGE],
  ])('page "%s" becomes %i', (page, expected) => {
    expect(parseListParams({ page }).page).toBe(expected);
  });

  it('keeps the deepest page inside the 10,000 result window', () => {
    expect(MAX_PAGE * 20).toBeLessThanOrEqual(10_000);
  });
});

describe('listsHref', () => {
  it('is the plain URL for the defaults', () => {
    expect(listsHref({})).toBe('/lists');
    expect(listsHref({ q: '', filter: 'all', page: 1 })).toBe('/lists');
  });

  it('includes only what differs from the defaults', () => {
    expect(listsHref({ filter: 'failed' })).toBe('/lists?status=failed');
    expect(listsHref({ page: 2 })).toBe('/lists?page=2');
    expect(listsHref({ q: 'Emma', filter: 'review', page: 3 })).toBe('/lists?q=Emma&status=review&page=3');
  });

  it('encodes the search so it survives the round trip', () => {
    const href = listsHref({ q: 'a&b=c d*?' });
    expect(href).toBe('/lists?q=a%26b%3Dc+d*%3F');
    const back = parseListParams(Object.fromEntries(new URL(href, 'http://x').searchParams));
    expect(back.q).toBe('a&b=c d*?');
  });
});
