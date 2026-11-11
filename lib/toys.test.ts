import { describe, expect, it } from 'vitest';
import { bulkFailures, toBulkOperations, toys } from './toys';

describe('toy catalog', () => {
  it('has unique ids', () => {
    expect(new Set(toys.map((t) => t.id)).size).toBe(toys.length);
  });

  it('has sensible ages and prices', () => {
    for (const t of toys) {
      expect(t.age_min, t.id).toBeGreaterThanOrEqual(0);
      expect(t.age_min, t.id).toBeLessThanOrEqual(t.age_max);
      expect(t.price, t.id).toBeGreaterThan(0);
    }
  });

  it('has the text fields that feed the semantic field', () => {
    for (const t of toys) {
      expect(t.name.trim(), t.id).not.toBe('');
      expect(t.description.trim(), t.id).not.toBe('');
      expect(t.category.trim(), t.id).not.toBe('');
    }
  });

  it('covers several categories', () => {
    expect(new Set(toys.map((t) => t.category)).size).toBeGreaterThan(5);
  });
});

describe('toBulkOperations', () => {
  it('emits an action line then a document per toy, keyed by id so re-runs overwrite', () => {
    const ops = toBulkOperations('toys');
    expect(ops).toHaveLength(toys.length * 2);
    expect(ops[0]).toEqual({ index: { _index: 'toys', _id: toys[0].id } });
  });

  it('does not put the id inside the document body', () => {
    const { id, ...rest } = toys[0];
    expect(toBulkOperations('toys')[1]).toEqual(rest);
    expect(id).toBeTruthy();
  });

  it('targets the index it is given', () => {
    const ops = toBulkOperations('other', [toys[0]]);
    expect(ops[0]).toEqual({ index: { _index: 'other', _id: toys[0].id } });
  });
});

describe('bulkFailures', () => {
  it('returns nothing when every item succeeded', () => {
    expect(bulkFailures([{ index: { _id: 'a' } }, { index: { _id: 'b' } }])).toEqual([]);
  });

  it('names each failed item and prefers the root cause', () => {
    const items = [
      { index: { _id: 'a' } },
      { index: { _id: 'b', error: { reason: 'failed', caused_by: { reason: 'inference 403' } } } },
      { index: { _id: 'c', error: { reason: 'mapping conflict' } } },
    ];
    expect(bulkFailures(items)).toEqual([
      { id: 'b', reason: 'inference 403' },
      { id: 'c', reason: 'mapping conflict' },
    ]);
  });

  it('copes with missing ids and reasons', () => {
    expect(bulkFailures([{ index: { error: {} } }])).toEqual([{ id: 'unknown', reason: 'unknown error' }]);
  });

  it('ignores items that are not index results', () => {
    expect(bulkFailures([{}])).toEqual([]);
  });
});
