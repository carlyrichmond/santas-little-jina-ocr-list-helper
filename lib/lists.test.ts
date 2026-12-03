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
  confirmList,
  createList,
  getList,
  getListImage,
  recentLists,
  escapeWildcard,
  LIST_FILTERS,
  LISTS_PAGE_SIZE,
  releaseList,
  saveTranscript,
  searchLists,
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

const photo = { image_data: 'AAAA', image_content_type: 'image/jpeg' };

// The only fields the API may return. The photo is deliberately not one of them.
const ALLOWED = ['child_name', 'source', 'ocr_markdown', 'status', 'error', 'confirmed_at', 'created_at', 'updated_at'];

describe('createList', () => {
  it('indexes one pending list document with timestamps', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    await createList({ child_name: 'Emma', source: 'camera' }, photo);

    expect(client.index).toHaveBeenCalledTimes(1);
    const arg = client.index.mock.calls[0][0];
    expect(arg).toMatchObject({ index: 'christmas-lists' });
    expect(arg.document).toMatchObject({ child_name: 'Emma', status: 'pending', source: 'camera' });
    expect(arg.document.created_at).toBe(arg.document.updated_at);
  });

  it('stores the photo as fields of the same document: one document, one source of truth', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    await createList({ child_name: 'Emma', source: 'camera' }, photo);

    const { document } = client.index.mock.calls[0][0];
    expect(document).toMatchObject({ image_data: 'AAAA', image_content_type: 'image/jpeg' });
  });

  it('does not make the upload wait for an index refresh, which would add seconds to every upload', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    await createList({ child_name: 'Emma', source: 'camera' }, photo);
    expect(client.index.mock.calls[0][0]).not.toHaveProperty('refresh');
  });

  it('writes nothing to any other index', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    await createList({ child_name: 'Emma', source: 'camera' }, photo);
    expect(client.index.mock.calls.map(([arg]) => arg.index)).toEqual(['christmas-lists']);
  });

  it('returns the ID Elasticsearch generated, whatever its shape', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    expect(await createList({ child_name: 'Emma', source: 'camera' }, photo)).toBe('AU3xK9bQ2wZ7mP1dRt8L');
  });

  it('does not supply its own ID, so Elasticsearch generates one and a list can never overwrite another', async () => {
    client.index.mockResolvedValue({ _id: 'AU3xK9bQ2wZ7mP1dRt8L' });
    await createList({ child_name: 'Emma', source: 'camera' }, photo);
    expect(client.index.mock.calls[0][0]).not.toHaveProperty('id');
  });

  it('rethrows when the write fails, leaving nothing half-written', async () => {
    client.index.mockRejectedValue(esError(500));
    await expect(createList({ child_name: 'Emma', source: 'camera' }, photo)).rejects.toThrow();
    expect(client.index).toHaveBeenCalledTimes(1);
  });
});

describe('getList', () => {
  it('reads the list from the lists index with an allowlist of fields', async () => {
    client.get.mockResolvedValue({ _source: { child_name: 'Emma' } });
    expect(await getList('abc')).toEqual({ child_name: 'Emma' });
    expect(client.get.mock.calls[0][0]).toMatchObject({
      index: 'christmas-lists',
      id: 'abc',
      _source_includes: ALLOWED,
    });
  });

  it('can never ask for the photo: it is stored in the same document but never returned with the list', async () => {
    client.get.mockResolvedValue({ _source: { child_name: 'Emma' } });
    await getList('abc');
    const includes = client.get.mock.calls[0][0]._source_includes as string[];
    expect(includes).not.toContain('image_data');
    expect(includes).not.toContain('image_content_type');
  });

  it('returns null for a 404 and rethrows other errors', async () => {
    client.get.mockRejectedValueOnce(esError(404));
    expect(await getList('missing')).toBeNull();
    client.get.mockRejectedValueOnce(esError(500));
    await expect(getList('boom')).rejects.toThrow();
  });
});

describe('getListImage', () => {
  it('reads only the two photo fields from the list document', async () => {
    client.get.mockResolvedValue({ _source: photo });
    expect(await getListImage('abc')).toEqual(photo);
    expect(client.get.mock.calls[0][0]).toMatchObject({
      index: 'christmas-lists',
      id: 'abc',
      _source_includes: ['image_data', 'image_content_type'],
    });
  });

  it('returns null when the list has no photo, or does not exist, and rethrows other errors', async () => {
    client.get.mockResolvedValueOnce({ _source: {} });
    expect(await getListImage('no-photo')).toBeNull();
    client.get.mockResolvedValueOnce({ _source: { image_data: '', image_content_type: 'image/png' } });
    expect(await getListImage('empty-photo')).toBeNull();
    client.get.mockResolvedValueOnce({ _source: undefined });
    expect(await getListImage('empty')).toBeNull();
    client.get.mockRejectedValueOnce(esError(404));
    expect(await getListImage('missing')).toBeNull();
    client.get.mockRejectedValueOnce(esError(500));
    await expect(getListImage('boom')).rejects.toThrow();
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

describe('saveTranscript', () => {
  it('replaces the transcript, drops the embedding, clears the confirmation and stamps updated_at in one update', async () => {
    client.update.mockResolvedValue({});
    await saveTranscript('abc', '- a red bike');

    expect(client.update).toHaveBeenCalledTimes(1);
    const arg = client.update.mock.calls[0][0];
    expect(arg).toMatchObject({ index: 'christmas-lists', id: 'abc' });
    expect(arg).not.toHaveProperty('doc');
    expect(arg.script.lang).toBe('painless');
    // Removing the field (not setting it to null) deletes the stored inference chunks too.
    expect(arg.script.source).toContain("ctx._source.remove('ocr_semantic')");
    expect(arg.script.source).toContain('ctx._source.confirmed_at = null');
    expect(arg.script.source).toContain('ctx._source.ocr_markdown = params.text');
    expect(arg.script.source).toContain('ctx._source.updated_at = params.now');
    expect(arg.script.params.text).toBe('- a red bike');
    expect(new Date(arg.script.params.now).toISOString()).toBe(arg.script.params.now);
  });

  it('passes the text as a parameter and never builds it into the script (no script injection)', async () => {
    client.update.mockResolvedValue({});
    const hostile = `'; ctx._source.remove('status'); //`;
    await saveTranscript('abc', hostile);

    const { script } = client.update.mock.calls[0][0];
    expect(script.source).not.toContain(hostile);
    expect(script.source).not.toContain("remove('status')");
    expect(script.params.text).toBe(hostile);
  });

  it('rethrows a failed update', async () => {
    client.update.mockRejectedValue(esError(500));
    await expect(saveTranscript('abc', 'x')).rejects.toThrow();
  });
});

describe('confirmList', () => {
  const doneDoc = (extra: object = {}) => stored('done', 0, { ocr_markdown: '- a bike', ...extra });

  it('embeds the text it read, guarded by the sequence number of that read, and writes nothing else', async () => {
    client.get.mockResolvedValue(doneDoc());
    client.update.mockResolvedValue({});
    const before = Date.now();

    const result = await confirmList('abc', '- a bike');

    expect(result.kind).toBe('confirmed');
    expect(client.update).toHaveBeenCalledTimes(1);
    const arg = client.update.mock.calls[0][0];
    expect(arg).toMatchObject({ index: 'christmas-lists', id: 'abc', if_seq_no: 5, if_primary_term: 1 });
    expect(Object.keys(arg.doc).sort()).toEqual(['confirmed_at', 'ocr_semantic', 'updated_at']);
    expect(arg.doc.ocr_semantic).toBe('- a bike');
    expect(arg.doc.confirmed_at).toBe(arg.doc.updated_at);
    expect(new Date(arg.doc.confirmed_at).toISOString()).toBe(arg.doc.confirmed_at);
    expect(new Date(arg.doc.confirmed_at).getTime()).toBeGreaterThanOrEqual(before);
    expect(result).toEqual({ kind: 'confirmed', confirmed_at: arg.doc.confirmed_at });
  });

  it('reads only the allowlisted fields, never the photo', async () => {
    client.get.mockResolvedValue(doneDoc());
    client.update.mockResolvedValue({});
    await confirmList('abc', '- a bike');
    expect(client.get.mock.calls[0][0]).toMatchObject({
      index: 'christmas-lists',
      id: 'abc',
      _source_includes: ALLOWED,
    });
  });

  it('is not found for a 404, or a response without a source or concurrency tokens', async () => {
    client.get.mockRejectedValueOnce(esError(404));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_found' });
    client.get.mockResolvedValueOnce({ _source: undefined, _seq_no: 1, _primary_term: 1 });
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_found' });
    client.get.mockResolvedValueOnce({ _source: { ...baseDoc, status: 'done', ocr_markdown: 'x' } });
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_found' });
    client.get.mockResolvedValueOnce({ ...doneDoc(), _primary_term: undefined });
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_found' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it.each(['pending', 'processing', 'failed'])(
    'is not ready while the list is %s, and writes nothing',
    async (status) => {
      client.get.mockResolvedValue(stored(status, 0, { ocr_markdown: 'some text' }));
      expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_ready' });
      expect(client.update).not.toHaveBeenCalled();
    },
  );

  it('is not ready when the transcript is missing, empty or only whitespace', async () => {
    client.get.mockResolvedValueOnce(stored('done'));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_ready' });
    client.get.mockResolvedValueOnce(stored('done', 0, { ocr_markdown: '' }));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_ready' });
    client.get.mockResolvedValueOnce(stored('done', 0, { ocr_markdown: ' \n\t ' }));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'not_ready' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('is idempotent: an already confirmed list returns its existing time and writes nothing', async () => {
    client.get.mockResolvedValue(doneDoc({ confirmed_at: '2026-11-30T09:00:00.000Z' }));
    expect(await confirmList('x', '- a bike')).toEqual({
      kind: 'already_confirmed',
      confirmed_at: '2026-11-30T09:00:00.000Z',
    });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('is changed, not idempotent, when a confirmed list has different text, and writes nothing', async () => {
    client.get.mockResolvedValue(doneDoc({ confirmed_at: '2026-11-30T09:00:00.000Z' }));
    expect(await confirmList('x', '- a drum')).toEqual({ kind: 'changed' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('checks in order: not_ready, then changed, then already_confirmed', async () => {
    const confirmed = '2026-11-30T09:00:00.000Z';
    // Not done: not_ready wins over a text difference and over a confirmation.
    client.get.mockResolvedValueOnce(stored('failed', 0, { ocr_markdown: '- a bike', confirmed_at: confirmed }));
    expect(await confirmList('x', 'other')).toEqual({ kind: 'not_ready' });
    // Done and confirmed but different text: changed wins over already_confirmed.
    client.get.mockResolvedValueOnce(doneDoc({ confirmed_at: confirmed }));
    expect(await confirmList('x', 'other')).toEqual({ kind: 'changed' });
    // Same text: already_confirmed.
    client.get.mockResolvedValueOnce(doneDoc({ confirmed_at: confirmed }));
    expect((await confirmList('x', '- a bike')).kind).toBe('already_confirmed');
    expect(client.update).not.toHaveBeenCalled();
  });

  it('treats a null confirmed_at as unconfirmed', async () => {
    client.get.mockResolvedValue(doneDoc({ confirmed_at: null }));
    client.update.mockResolvedValue({});
    expect((await confirmList('x', '- a bike')).kind).toBe('confirmed');
  });

  it('reports a conflict, not an error, when the guarded write gets a 409 (edited since the read)', async () => {
    client.get.mockResolvedValue(doneDoc());
    client.update.mockRejectedValue(esError(409));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'conflict' });
  });

  it.each([
    ['trailing whitespace', '- a bike '],
    ['a different case', '- A bike'],
    ['leading whitespace', ' - a bike'],
    ['a different line ending', '- a bike\r\n'],
    ['entirely different text', '- a drum'],
    ['empty text', ''],
  ])('is changed, and writes nothing, when the text the person saw differs by %s', async (_why, seen) => {
    client.get.mockResolvedValue(doneDoc());
    expect(await confirmList('x', seen)).toEqual({ kind: 'changed' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('compares with strict equality: the stored text is not trimmed before it is compared', async () => {
    client.get.mockResolvedValue(stored('done', 0, { ocr_markdown: '- a bike\n' }));
    expect(await confirmList('x', '- a bike')).toEqual({ kind: 'changed' });
    client.update.mockResolvedValue({});
    expect((await confirmList('x', '- a bike\n')).kind).toBe('confirmed');
    expect(client.update.mock.calls[0][0].doc.ocr_semantic).toBe('- a bike\n');
  });

  it('compares text before already_confirmed, so a stale tab is never told its text is confirmed', async () => {
    client.get.mockResolvedValue(doneDoc({ confirmed_at: '2026-11-30T09:00:00.000Z' }));
    expect(await confirmList('x', 'text from before an edit')).toEqual({ kind: 'changed' });
    expect(client.update).not.toHaveBeenCalled();
  });

  it('checks readiness before comparing text', async () => {
    client.get.mockResolvedValue(stored('processing', 0, { ocr_markdown: 'partial' }));
    expect(await confirmList('x', 'something else')).toEqual({ kind: 'not_ready' });
  });

  describe('when the guarded write gets a 409', () => {
    it("returns the winner's confirmation, after exactly one re-read, if another confirm got there first", async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      client.get.mockResolvedValueOnce({
        _source: { ...baseDoc, status: 'done', ocr_markdown: '- a bike', confirmed_at: '2026-11-30T10:00:00.000Z' },
      });

      expect(await confirmList('x', '- a bike')).toEqual({
        kind: 'already_confirmed',
        confirmed_at: '2026-11-30T10:00:00.000Z',
      });
      expect(client.get).toHaveBeenCalledTimes(2);
      expect(client.update).toHaveBeenCalledTimes(1);
      // The re-read goes through the allowlist too, so it can never return the photo.
      expect(client.get.mock.calls[1][0]._source_includes).toEqual(ALLOWED);
    });

    it('is a conflict if the re-read shows the same text but the list is still unconfirmed', async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      client.get.mockResolvedValueOnce({
        _source: { ...baseDoc, status: 'done', ocr_markdown: '- a bike', confirmed_at: null },
      });

      expect(await confirmList('x', '- a bike')).toEqual({ kind: 'conflict' });
      expect(client.get).toHaveBeenCalledTimes(2);
    });

    it('is changed if the re-read shows different text, and never already_confirmed even if that text is confirmed', async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      // Another tab edited and then confirmed new text: the confirmation is real, but not for what this person saw.
      client.get.mockResolvedValueOnce({
        _source: { ...baseDoc, status: 'done', ocr_markdown: '- a drum', confirmed_at: '2026-11-30T10:00:00.000Z' },
      });

      expect(await confirmList('x', '- a bike')).toEqual({ kind: 'changed' });
      expect(client.get).toHaveBeenCalledTimes(2);
      expect(client.update).toHaveBeenCalledTimes(1);
    });

    it('is changed if the re-read shows different, unconfirmed text (edited after the read)', async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      client.get.mockResolvedValueOnce({
        _source: { ...baseDoc, status: 'done', ocr_markdown: '- a drum', confirmed_at: null },
      });
      expect(await confirmList('x', '- a bike')).toEqual({ kind: 'changed' });
    });

    it('is a conflict if the re-read finds no list (deleted meanwhile)', async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      client.get.mockRejectedValueOnce(esError(404));
      expect(await confirmList('x', '- a bike')).toEqual({ kind: 'conflict' });
    });

    it('rethrows when the re-read itself fails, rather than guessing', async () => {
      client.get.mockResolvedValueOnce(doneDoc());
      client.update.mockRejectedValue(esError(409));
      client.get.mockRejectedValueOnce(esError(503));
      await expect(confirmList('x', '- a bike')).rejects.toThrow();
    });

    it('does not re-read for any other write error', async () => {
      client.get.mockResolvedValue(doneDoc());
      client.update.mockRejectedValue(esError(500));
      await expect(confirmList('x', '- a bike')).rejects.toThrow();
      expect(client.get).toHaveBeenCalledTimes(1);
    });
  });

  it('rethrows other write errors (embedding endpoint down, 5xx) and a failed read', async () => {
    client.get.mockResolvedValue(doneDoc());
    client.update.mockRejectedValue(esError(500));
    await expect(confirmList('x', '- a bike')).rejects.toThrow();
    client.update.mockRejectedValue(new Error('socket hang up'));
    await expect(confirmList('x', '- a bike')).rejects.toThrow('socket hang up');
    client.get.mockRejectedValue(esError(503));
    await expect(confirmList('x', '- a bike')).rejects.toThrow();
  });
});

describe('the API allowlist', () => {
  it('includes confirmed_at but never the embedding or the photo, on every read path', async () => {
    client.get.mockResolvedValue({ _source: {} });
    client.search.mockResolvedValue({ hits: { hits: [] } });
    await getList('abc');
    await recentLists(1);
    for (const includes of [
      client.get.mock.calls[0][0]._source_includes,
      client.search.mock.calls[0][0]._source_includes,
    ]) {
      expect(includes).toContain('confirmed_at');
      expect(includes).not.toContain('ocr_semantic');
      expect(includes).not.toContain('image_data');
      expect(includes).not.toContain('image_content_type');
    }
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
    expect((claim as { list: object }).list).not.toHaveProperty('image_data');
    // Claiming never reads the photo from the document: it asks for the allowlisted fields only.
    expect(client.get.mock.calls[0][0]).toMatchObject({ index: 'christmas-lists', _source_includes: ALLOWED });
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
  it('searches newest first and merges the ids in', async () => {
    client.search.mockResolvedValue({
      hits: { hits: [{ _id: 'a', _source: { child_name: 'Emma', status: 'done' } }] },
    });
    const lists = await recentLists(5);

    expect(client.search.mock.calls[0][0]).toMatchObject({
      index: 'christmas-lists',
      size: 5,
      sort: [{ created_at: 'desc' }],
      _source_includes: ALLOWED,
    });
    expect(client.search.mock.calls[0][0]._source_includes).not.toContain('image_data');
    expect(lists).toEqual([{ id: 'a', child_name: 'Emma', status: 'done' }]);
  });
});

describe('escapeWildcard', () => {
  it('escapes *, ? and the backslash so they match themselves', () => {
    expect(escapeWildcard('a*b?c\\d')).toBe('a\\*b\\?c\\\\d');
  });

  it('leaves ordinary text, including quotes and unicode, alone', () => {
    expect(escapeWildcard("O'Brien Zoë")).toBe("O'Brien Zoë");
  });
});

describe('searchLists', () => {
  const bucket = (n: number) => ({ doc_count: n });
  const response = (extra: object = {}) => ({
    hits: {
      total: { value: 1, relation: 'eq' },
      hits: [{ _id: 'a', _source: { child_name: 'Emma', status: 'done' } }],
    },
    aggregations: {
      counts: {
        buckets: {
          all: bucket(7),
          review: bucket(3),
          confirmed: bucket(2),
          failed: bucket(1),
          processing: bucket(0),
          pending: bucket(1),
        },
      },
      overall: {
        counts: {
          buckets: {
            all: bucket(9),
            review: bucket(4),
            confirmed: bucket(3),
            failed: bucket(1),
            processing: bucket(0),
            pending: bucket(1),
          },
        },
      },
    },
    ...extra,
  });
  const sent = () => client.search.mock.calls[0][0];

  it('sends one search: newest first (created_at only, since _id sorting needs fielddata), exact total, allowlisted fields, match_all and no post_filter', async () => {
    client.search.mockResolvedValue(response());
    await searchLists();

    expect(client.search).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      index: 'christmas-lists',
      from: 0,
      size: LISTS_PAGE_SIZE,
      sort: [{ created_at: 'desc' }],
      track_total_hits: true,
      _source_includes: ALLOWED,
      query: { match_all: {} },
    });
    expect(sent()).not.toHaveProperty('post_filter');
    expect(sent()._source_includes).not.toContain('image_data');
    expect(LISTS_PAGE_SIZE).toBe(20);
  });

  it('searches the name with a case-insensitive wildcard, trimmed', async () => {
    client.search.mockResolvedValue(response());
    await searchLists({ q: '  emm  ' });
    expect(sent().query).toEqual({ wildcard: { child_name: { value: '*emm*', case_insensitive: true } } });
  });

  it('escapes wildcard characters in the search so they are taken literally', async () => {
    client.search.mockResolvedValue(response());
    await searchLists({ q: 'a*b?c\\' });
    expect(sent().query.wildcard.child_name.value).toBe('*a\\*b\\?c\\\\*');
  });

  it('treats a blank search as no search', async () => {
    client.search.mockResolvedValue(response());
    await searchLists({ q: '   ' });
    expect(sent().query).toEqual({ match_all: {} });
  });

  it('puts the status filter in post_filter, never in the query, so the counts ignore it', async () => {
    const expected = {
      review: { bool: { filter: [{ term: { status: 'done' } }], must_not: [{ exists: { field: 'confirmed_at' } }] } },
      confirmed: { bool: { filter: [{ term: { status: 'done' } }, { exists: { field: 'confirmed_at' } }] } },
      failed: { term: { status: 'failed' } },
      processing: { term: { status: 'processing' } },
      pending: { term: { status: 'pending' } },
    };
    for (const filter of LIST_FILTERS.filter((f) => f !== 'all')) {
      client.search.mockReset();
      client.search.mockResolvedValue(response());
      await searchLists({ q: 'em', filter });
      expect(sent().post_filter, filter).toEqual(expected[filter as keyof typeof expected]);
      expect(JSON.stringify(sent().query), filter).not.toContain('status');
    }
  });

  it.each([
    [1, 0],
    [2, 20],
    [5, 80],
    [0, 0],
    [-3, 0],
  ])('page %i starts at offset %i', async (page, from) => {
    client.search.mockResolvedValue(response());
    await searchLists({ page });
    expect(sent().from).toBe(from);
    expect(sent().size).toBe(20);
  });

  it('asks for a count per filter, for the search and again globally', async () => {
    client.search.mockResolvedValue(response());
    await searchLists({ q: 'em', filter: 'failed' });
    const { counts, overall } = sent().aggs;
    const names = Object.keys(counts.filters.filters);
    expect(names).toEqual(['all', ...LIST_FILTERS.filter((f) => f !== 'all')]);
    expect(counts.filters.filters.all).toEqual({ match_all: {} });
    expect(counts.filters.filters.failed).toEqual({ term: { status: 'failed' } });
    expect(overall.global).toEqual({});
    expect(overall.aggs.counts.filters.filters).toEqual(counts.filters.filters);
  });

  it('parses the lists, total, counts and overall counts, merging each id into its list', async () => {
    client.search.mockResolvedValue(response());
    const page = await searchLists();
    expect(page.lists).toEqual([{ id: 'a', child_name: 'Emma', status: 'done' }]);
    expect(page.total).toBe(1);
    expect(page.counts).toEqual({ all: 7, review: 3, confirmed: 2, failed: 1, processing: 0, pending: 1 });
    expect(page.overall).toEqual({ all: 9, review: 4, confirmed: 3, failed: 1, processing: 0, pending: 1 });
  });

  it('reads hits.total whether it is a number or an object', async () => {
    client.search.mockResolvedValue(response({ hits: { total: 42, hits: [] } }));
    expect((await searchLists()).total).toBe(42);
    client.search.mockResolvedValue(response({ hits: { total: { value: 17, relation: 'gte' }, hits: [] } }));
    expect((await searchLists()).total).toBe(17);
    client.search.mockResolvedValue(response({ hits: { hits: [] } }));
    expect((await searchLists()).total).toBe(0);
  });

  it('gives zero counts when the aggregations are missing or a bucket is absent', async () => {
    const zero = { all: 0, review: 0, confirmed: 0, failed: 0, processing: 0, pending: 0 };
    client.search.mockResolvedValue({ hits: { total: 0, hits: [] } });
    const none = await searchLists();
    expect(none.counts).toEqual(zero);
    expect(none.overall).toEqual(zero);

    client.search.mockResolvedValue({
      hits: { total: 0, hits: [] },
      aggregations: { counts: { buckets: { all: bucket(2) } } },
    });
    const partial = await searchLists();
    expect(partial.counts).toEqual({ ...zero, all: 2 });
    expect(partial.overall).toEqual(zero);
  });

  it('lets a search error reach the caller', async () => {
    client.search.mockRejectedValue(esError(404));
    await expect(searchLists()).rejects.toThrow();
  });
});
