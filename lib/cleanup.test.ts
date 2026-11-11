import { describe, expect, it } from 'vitest';
import { splitEndpoints } from './cleanup';

const ocr = { taskType: 'document_extraction', id: 'jina-ocr' };
const embed = { taskType: 'text_embedding', id: 'santa-embed' };

describe('splitEndpoints', () => {
  it('deletes custom endpoints', () => {
    expect(splitEndpoints([ocr, embed])).toEqual({ deletable: [ocr, embed], skipped: [] });
  });

  it('never deletes preconfigured endpoints (leading ".") and reports them as skipped', () => {
    const preconfigured = { taskType: 'document_extraction', id: '.jina-reader' };
    expect(splitEndpoints([preconfigured, embed])).toEqual({ deletable: [embed], skipped: [preconfigured] });
  });

  it('skips everything when all endpoints are preconfigured', () => {
    const all = [
      { taskType: 'document_extraction', id: '.jina-reader' },
      { taskType: 'text_embedding', id: '.jina-embeddings-v5-text-small' },
    ];
    expect(splitEndpoints(all)).toEqual({ deletable: [], skipped: all });
  });

  it('only treats a leading dot as preconfigured', () => {
    const dotted = { taskType: 'text_embedding', id: 'my.embed' };
    expect(splitEndpoints([dotted]).deletable).toEqual([dotted]);
  });

  it('handles an empty list', () => {
    expect(splitEndpoints([])).toEqual({ deletable: [], skipped: [] });
  });
});
