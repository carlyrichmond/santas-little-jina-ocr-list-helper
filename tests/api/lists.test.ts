import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lists = vi.hoisted(() => ({
  createList: vi.fn(),
  recentLists: vi.fn(),
  getList: vi.fn(),
  getListImage: vi.fn(),
  saveTranscript: vi.fn(),
}));
vi.mock('@/lib/lists', () => lists);

import { GET as getImage } from '@/app/api/lists/[id]/image/route';
import { GET as getOne, PATCH } from '@/app/api/lists/[id]/route';
import { GET as getAll, POST } from '@/app/api/lists/route';
import { MAX_BASE64_LENGTH, MAX_BODY_LENGTH } from '@/lib/validation';

const ctx = (id = 'abc') => ({ params: Promise.resolve({ id }) });
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://test/api/lists', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const valid = { childName: 'Emma', image: { base64: 'AAAA', contentType: 'image/jpeg' }, source: 'camera' };

beforeEach(() => Object.values(lists).forEach((fn) => fn.mockReset()));

describe('GET /api/lists', () => {
  it('returns the recent lists', async () => {
    lists.recentLists.mockResolvedValue([{ id: 'a' }]);
    const res = await getAll();
    expect(await res.json()).toEqual([{ id: 'a' }]);
    expect(lists.recentLists).toHaveBeenCalledWith(10);
  });
});

describe('POST /api/lists', () => {
  it('creates a list and returns its URL', async () => {
    lists.createList.mockResolvedValue('new-id');
    const res = await POST(post(valid));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'new-id', listUrl: '/lists/new-id' });
    expect(lists.createList).toHaveBeenCalledWith(
      { child_name: 'Emma', source: 'camera' },
      { image_data: 'AAAA', image_content_type: 'image/jpeg' },
    );
  });

  it('rejects a declared Content-Length over the cap before reading the body', async () => {
    const res = await POST(post(valid, { 'content-length': String(MAX_BODY_LENGTH + 1) }));
    expect(res.status).toBe(413);
    expect(lists.createList).not.toHaveBeenCalled();
  });

  it('rejects an oversized body even when Content-Length is absent', async () => {
    const res = await POST(post('x'.repeat(MAX_BODY_LENGTH + 1)));
    expect(res.status).toBe(413);
  });

  it('returns 413 when only the image field is too large', async () => {
    const big = { ...valid, image: { ...valid.image, base64: 'A'.repeat(MAX_BASE64_LENGTH + 1) } };
    const res = await POST(post(big));
    expect(res.status).toBe(413);
    expect((await res.json()).error).toBe('Image is too large');
  });

  it('returns 400 for invalid JSON', async () => {
    expect((await POST(post('{not json'))).status).toBe(400);
  });

  it('returns 400 for a schema violation, including script-capable image types', async () => {
    expect((await POST(post({ ...valid, childName: ' ' }))).status).toBe(400);
    const svg = { ...valid, image: { base64: 'AAAA', contentType: 'image/svg+xml' } };
    expect((await POST(post(svg))).status).toBe(400);
    expect(lists.createList).not.toHaveBeenCalled();
  });
});

describe('GET /api/lists/[id]', () => {
  it('returns the list, or 404', async () => {
    lists.getList.mockResolvedValueOnce({ child_name: 'Emma' });
    expect(await (await getOne(new Request('http://t'), ctx())).json()).toEqual({ child_name: 'Emma' });
    lists.getList.mockResolvedValueOnce(null);
    expect((await getOne(new Request('http://t'), ctx())).status).toBe(404);
  });
});

describe('PATCH /api/lists/[id]', () => {
  const patch = (body: unknown) =>
    new Request('http://t', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('saves edits to a finished list', async () => {
    lists.getList.mockResolvedValue({ status: 'done' });
    const res = await PATCH(patch({ ocr_markdown: '- a bike' }), ctx());
    expect(res.status).toBe(200);
    expect(lists.saveTranscript).toHaveBeenCalledWith('abc', '- a bike');
  });

  it('saves through saveTranscript, which also un-confirms the list', async () => {
    lists.getList.mockResolvedValue({ status: 'done', confirmed_at: '2026-11-30T10:00:00.000Z' });
    await PATCH(patch({ ocr_markdown: 'new' }), ctx());
    expect(lists.saveTranscript).toHaveBeenCalledTimes(1);
  });

  it('does not save when the list is pending or failed either', async () => {
    for (const status of ['pending', 'failed']) {
      lists.getList.mockResolvedValue({ status });
      expect((await PATCH(patch({ ocr_markdown: 'x' }), ctx())).status).toBe(409);
    }
    expect(lists.saveTranscript).not.toHaveBeenCalled();
  });

  describe('when Elasticsearch fails', () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => errorSpy.mockRestore());

    const expectGeneric502 = async (res: Response, failure: Error) => {
      expect(res.status).toBe(502);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'Could not save your edits. Please try again.' });
      expect(text).not.toContain(failure.message);
      expect(errorSpy).toHaveBeenCalledWith(expect.any(String), failure);
    };

    it('returns 502 when reading the list fails, with the real error only in the log', async () => {
      const failure = new Error('connect ECONNREFUSED https://internal.example:9243');
      lists.getList.mockRejectedValue(failure);
      await expectGeneric502(await PATCH(patch({ ocr_markdown: 'x' }), ctx()), failure);
      expect(lists.saveTranscript).not.toHaveBeenCalled();
    });

    it('returns 502 when saving fails (for example an index without the confirm fields)', async () => {
      const failure = new Error('strict_dynamic_mapping_exception: dynamic introduction of [confirmed_at]');
      lists.getList.mockResolvedValue({ status: 'done' });
      lists.saveTranscript.mockRejectedValue(failure);
      await expectGeneric502(await PATCH(patch({ ocr_markdown: 'x' }), ctx()), failure);
    });

    it('still answers 404, 409 and 400 as before, without logging an error', async () => {
      lists.getList.mockResolvedValueOnce(null);
      expect((await PATCH(patch({ ocr_markdown: 'x' }), ctx())).status).toBe(404);
      lists.getList.mockResolvedValueOnce({ status: 'processing' });
      expect((await PATCH(patch({ ocr_markdown: 'x' }), ctx())).status).toBe(409);
      expect((await PATCH(patch('{nope'), ctx())).status).toBe(400);
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });

  it('returns 409 while the list is still being read, so an edit is not overwritten', async () => {
    lists.getList.mockResolvedValue({ status: 'processing' });
    const res = await PATCH(patch({ ocr_markdown: 'x' }), ctx());
    expect(res.status).toBe(409);
    expect(lists.saveTranscript).not.toHaveBeenCalled();
  });

  it('returns 400 for a bad body and 404 for a missing list', async () => {
    expect((await PATCH(patch('{nope'), ctx())).status).toBe(400);
    expect((await PATCH(patch({ ocr_markdown: 'x'.repeat(100_001) }), ctx())).status).toBe(400);
    lists.getList.mockResolvedValue(null);
    expect((await PATCH(patch({ ocr_markdown: 'x' }), ctx())).status).toBe(404);
  });
});

describe('GET /api/lists/[id]/image', () => {
  it('serves the image with hardening headers', async () => {
    lists.getListImage.mockResolvedValue({ image_data: 'AAAA', image_content_type: 'image/png' });
    const res = await getImage(new Request('http://t'), ctx());
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect((await res.arrayBuffer()).byteLength).toBe(3);
  });

  it('serves an unrecognised stored type as an opaque download', async () => {
    lists.getListImage.mockResolvedValue({ image_data: 'AAAA', image_content_type: 'image/svg+xml' });
    const res = await getImage(new Request('http://t'), ctx());
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
  });

  it('looks the photo up by the list ID on its own, not through the list', async () => {
    lists.getListImage.mockResolvedValue({ image_data: 'AAAA', image_content_type: 'image/png' });
    await getImage(new Request('http://t'), ctx('some-list'));
    expect(lists.getListImage).toHaveBeenCalledWith('some-list');
    expect(lists.getList).not.toHaveBeenCalled();
  });

  it('returns 404 when there is no photo, or the stored photo is empty', async () => {
    lists.getListImage.mockResolvedValueOnce(null);
    expect((await getImage(new Request('http://t'), ctx())).status).toBe(404);
    lists.getListImage.mockResolvedValueOnce({ image_data: '', image_content_type: 'image/png' });
    expect((await getImage(new Request('http://t'), ctx())).status).toBe(404);
  });
});
