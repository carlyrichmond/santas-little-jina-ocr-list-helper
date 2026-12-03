import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lists = vi.hoisted(() => ({ confirmList: vi.fn() }));
vi.mock('@/lib/lists', () => lists);

import { POST } from '@/app/api/lists/[id]/confirm/route';

const ctx = (id = 'abc') => ({ params: Promise.resolve({ id }) });
const call = (id?: string) =>
  POST(new Request('http://t', { method: 'POST', body: JSON.stringify({ ocr_markdown: '- a bike' }) }), ctx(id));

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  lists.confirmList.mockReset();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

const withBody = (body: unknown) =>
  POST(
    new Request('http://t', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    ctx(),
  );

describe('POST /api/lists/[id]/confirm', () => {
  it('passes the transcript the person saw to confirmList, exactly as sent', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'confirmed', confirmed_at: '2026-11-30T10:00:00.000Z' });
    await withBody({ ocr_markdown: '- a bike \n' });
    expect(lists.confirmList).toHaveBeenCalledWith('abc', '- a bike \n');
  });

  it.each([
    ['no body', undefined],
    ['invalid JSON', '{nope'],
    ['an empty object', {}],
    ['a non-string transcript', { ocr_markdown: 5 }],
    ['an empty transcript', { ocr_markdown: '' }],
    ['a whitespace-only transcript', { ocr_markdown: '  \n\t' }],
    ['a transcript over 100000 characters', { ocr_markdown: 'x'.repeat(100_001) }],
  ])('returns 400 for %s and never calls confirmList', async (_why, body) => {
    const res =
      body === undefined ? await POST(new Request('http://t', { method: 'POST' }), ctx()) : await withBody(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid request' });
    expect(lists.confirmList).not.toHaveBeenCalled();
  });

  it('accepts a transcript of exactly 100000 characters', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'confirmed', confirmed_at: '2026-11-30T10:00:00.000Z' });
    expect((await withBody({ ocr_markdown: 'x'.repeat(100_000) })).status).toBe(200);
  });

  it('returns 409 with its own message when the text the person saw is not the stored transcript', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'changed' });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'The transcript has changed since you loaded it. Reload the page to see the latest text.',
      code: 'changed',
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns the same 409 when `changed` is for a list that is already confirmed (a stale tab)', async () => {
    // The route cannot tell the difference: confirmList decides, and a stale tab is never told it is confirmed.
    lists.confirmList.mockResolvedValue({ kind: 'changed' });
    const res = await withBody({ ocr_markdown: 'text from before the other tab confirmed new text' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/^The transcript has changed since you loaded it/);
  });

  it('keeps the three 409 messages and codes distinct so the person is told the right thing', async () => {
    const messages = new Set<string>();
    const codes: string[] = [];
    for (const kind of ['not_ready', 'changed', 'conflict']) {
      lists.confirmList.mockResolvedValue({ kind });
      const body = await (await call()).json();
      messages.add(body.error);
      codes.push(body.code);
    }
    expect(messages.size).toBe(3);
    // The code is the contract the page acts on, and it is the kind itself.
    expect(codes).toEqual(['not_ready', 'changed', 'conflict']);
  });

  it('returns 200 with confirmed_at when the transcript is confirmed', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'confirmed', confirmed_at: '2026-11-30T10:00:00.000Z' });
    const res = await call('list-1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ confirmed_at: '2026-11-30T10:00:00.000Z' });
    expect(lists.confirmList).toHaveBeenCalledWith('list-1', '- a bike');
  });

  it('returns 200 with the existing time when already confirmed (idempotent)', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'already_confirmed', confirmed_at: '2026-11-29T08:00:00.000Z' });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ confirmed_at: '2026-11-29T08:00:00.000Z' });
  });

  it('returns 404 for a list that does not exist', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'not_found' });
    const res = await call();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });

  it('returns 409 when the list is not done or has no transcript', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'not_ready' });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'The list is not ready to confirm', code: 'not_ready' });
  });

  it('returns 409 with its own message when the transcript was edited while confirming', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'conflict' });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'The transcript changed while confirming. Please try again.',
      code: 'conflict',
    });
  });

  it('returns 502 with a generic message and keeps the real error out of the response', async () => {
    const secret = 'inference endpoint https://internal.example:9243 key=abc123 unavailable';
    const failure = new Error(secret);
    lists.confirmList.mockRejectedValue(failure);

    const res = await call();

    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'Could not store the transcript for search. Please try again.' });
    expect(text).not.toContain('internal.example');
    expect(text).not.toContain('abc123');
    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it('does not log anything on the expected outcomes', async () => {
    lists.confirmList.mockResolvedValue({ kind: 'not_ready' });
    await call();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
