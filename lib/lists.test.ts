import { errors } from '@elastic/elasticsearch';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = {
  index: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  search: vi.fn(),
};
vi.mock('./es', () => ({ LISTS_INDEX: 'christmas-lists', getClient: () => client }));

import {
  claimList,
  createList,
  getList,
  getListWithImage,
  recentLists,
  releaseList,
  STALE_PROCESSING_MS,
  updateList,
} from './lists';

function esError(statusCode: number) {
  return new errors.ResponseError({
    statusCode,
    body: {},
    headers: {},
    warnings: null,
    meta: {} as never,
  } as never);
}

const baseDoc = {
  child_name: 'Emma',
  source: 'upload' as const,
  image_data: 'AAAA',
  created_at: '2026-11-10T10:00:00.000Z',
};

function stored(status: string, updatedAgoMs = 0, extra: object = {}) {
  return {
    _source: { ...baseDoc, status, updated_at: new Date(Date.now() - updatedAgoMs).toISOString(), ...extra },
    _seq_no: 5,
    _primary_term: 1,
  };
}

beforeEach(() => {
  Object.values(client).forEach((fn) => fn.mockReset());
});

describe('createList', () => {
  it('indexes a pending list with timestamps and waits for refresh', async () => {
    client.index.mockResolvedValue({});
    const id = await createList({ child_name: 'Emma', source: 'camera', image_data: 'AAAA' });

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const arg = client.index.mock.calls[0][0];
    expect(arg).toMatchObject({ index: 'christmas-lists', id, refresh: 'wait_for' });
    expect(arg.document).toMatchObject({ child_name: 'Emma', status: 'pending', source: 'camera' });
    expect(arg.document.created_at).toBe(arg.document.updated_at);
  });
});

describe('getList / getListWithImage', () => {
  it('excludes the image payload by default', async () => {
    client.get.mockResolvedValue({ _source: { child_name: 'Emma' } });
    await getList('abc');
    expect(client.get.mock.calls[0][0]).toMatchObject({ _source_excludes: ['image_data'] });
  });

  it('includes the image when asked', async () => {
    client.get.mockResolvedValue({ _source: { child_name: 'Emma' } });
    await getListWithImage('abc');
    expect(client.get.mock.calls[0][0]).not.toHaveProperty('_source_excludes');
  });

  it('returns null for a 404 and rethrows other errors', async () => {
    client.get.mockRejectedValueOnce(esError(404));
    expect(await getList('missing')).toBeNull();
    client.get.mockRejectedValueOnce(esError(500));
    await expect(getList('boom')).rejects.toThrow();
  });
});

describe('updateList', () => {
  it('stamps updated_at and keeps an explicit null so a previous error is cleared', async () => {
    client.update.mockResolvedValue({});
    await updateList('abc', { status: 'done', error: null });
    const { doc } = client.update.mock.calls[0][0];
    expect(doc.error).toBeNull();
    expect(doc.status).toBe('done');
    expect(new Date(doc.updated_at).getTime()).not.toBeNaN();
  });
});

describe('claimList', () => {
  it('returns not_found for a 404', async () => {
    client.get.mockRejectedValue(esError(404));
    expect(await claimList('x')).toEqual({ kind: 'not_found' });
  });

  it('returns not_found when the response has no source or concurrency tokens', async () => {
    client.get.mockResolvedValue({ _source: undefined });
    expect(await claimList('x')).toEqual({ kind: 'not_found' });
    client.get.mockResolvedValue({ _source: { ...baseDoc, status: 'pending' } });
    expect(await claimList('x')).toEqual({ kind: 'not_found' });
  });

  it('rethrows unexpected errors', async () => {
    client.get.mockRejectedValue(esError(500));
    await expect(claimList('x')).rejects.toThrow();
  });

  it('returns done with the stored transcript without updating', async () => {
    client.get.mockResolvedValue(stored('done', 0, { ocr_markdown: '- a bike' }));
    expect(await claimList('x')).toEqual({ kind: 'done', text: '- a bike' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('returns an empty transcript for a done list that has none', async () => {
    client.get.mockResolvedValue(stored('done'));
    expect(await claimList('x')).toEqual({ kind: 'done', text: '' });
  });

  it('returns busy for a fresh processing list without updating', async () => {
    client.get.mockResolvedValue(stored('processing', 1_000));
    expect(await claimList('x')).toEqual({ kind: 'busy' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('takes over a processing list that has gone stale', async () => {
    client.get.mockResolvedValue(stored('processing', STALE_PROCESSING_MS + 1_000));
    client.update.mockResolvedValue({ _seq_no: 6, _primary_term: 1 });
    expect((await claimList('x')).kind).toBe('claimed');
  });

  it('claims a pending list using optimistic concurrency', async () => {
    client.get.mockResolvedValue(stored('pending'));
    client.update.mockResolvedValue({ _seq_no: 6, _primary_term: 1 });

    const claim = await claimList('x');

    expect(claim).toMatchObject({ kind: 'claimed', seqNo: 6, primaryTerm: 1 });
    const arg = client.update.mock.calls[0][0];
    expect(arg).toMatchObject({ if_seq_no: 5, if_primary_term: 1 });
    expect(arg.doc).toMatchObject({ status: 'processing', error: null });
  });

  it('retries a failed list', async () => {
    client.get.mockResolvedValue(stored('failed', 0, { error: 'old' }));
    client.update.mockResolvedValue({ _seq_no: 6, _primary_term: 1 });
    expect((await claimList('x')).kind).toBe('claimed');
  });

  it('loses the race when the update conflicts (409)', async () => {
    client.get.mockResolvedValue(stored('pending'));
    client.update.mockRejectedValue(esError(409));
    expect(await claimList('x')).toEqual({ kind: 'busy' });
  });

  it('treats an update response without concurrency tokens as busy', async () => {
    client.get.mockResolvedValue(stored('pending'));
    client.update.mockResolvedValue({});
    expect(await claimList('x')).toEqual({ kind: 'busy' });
  });

  it('rethrows non-409 update errors', async () => {
    client.get.mockResolvedValue(stored('pending'));
    client.update.mockRejectedValue(esError(500));
    await expect(claimList('x')).rejects.toThrow();
  });
});

describe('releaseList', () => {
  it('puts the list back to pending guarded by the claim tokens', async () => {
    client.update.mockResolvedValue({});
    await releaseList('x', { seqNo: 6, primaryTerm: 1 });
    expect(client.update.mock.calls[0][0]).toMatchObject({
      if_seq_no: 6,
      if_primary_term: 1,
      doc: { status: 'pending' },
    });
  });

  it('swallows a 409 because something else has taken the list since', async () => {
    client.update.mockRejectedValue(esError(409));
    await expect(releaseList('x', { seqNo: 6, primaryTerm: 1 })).resolves.toBeUndefined();
  });

  it('rethrows other errors', async () => {
    client.update.mockRejectedValue(esError(500));
    await expect(releaseList('x', { seqNo: 6, primaryTerm: 1 })).rejects.toThrow();
  });
});

describe('recentLists', () => {
  it('searches newest first without image payloads and merges the ids in', async () => {
    client.search.mockResolvedValue({
      hits: { hits: [{ _id: 'a', _source: { child_name: 'Emma', status: 'done' } }] },
    });
    const lists = await recentLists(5);

    expect(client.search.mock.calls[0][0]).toMatchObject({
      size: 5,
      sort: [{ created_at: 'desc' }],
      _source_excludes: ['image_data'],
    });
    expect(lists).toEqual([{ id: 'a', child_name: 'Emma', status: 'done' }]);
  });
});
