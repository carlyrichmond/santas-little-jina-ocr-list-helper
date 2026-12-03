import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lists = vi.hoisted(() => ({
  claimList: vi.fn(),
  getListImage: vi.fn(),
  releaseList: vi.fn(),
  updateList: vi.fn(),
}));
const ocr = vi.hoisted(() => ({ streamOcr: vi.fn() }));
vi.mock('@/lib/lists', () => lists);
vi.mock('@/lib/ocr', () => ocr);

import { GET } from '@/app/api/lists/[id]/ocr/route';

const ctx = { params: Promise.resolve({ id: 'abc' }) };
const photo = { image_data: 'AAAA', image_content_type: 'image/png' };
const claimed = (extra: object = {}) => ({
  kind: 'claimed' as const,
  list: { child_name: 'Emma', status: 'processing', ...extra },
  seqNo: 6,
  primaryTerm: 1,
});

/** Parses an SSE body into [event, data] pairs. */
function events(body: string): [string, unknown][] {
  return body
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)![1];
      const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]);
      return [event, data];
    });
}

function deltas(...parts: string[]) {
  return async function* () {
    for (const p of parts) yield p;
  };
}

beforeEach(() => {
  Object.values(lists).forEach((fn) => fn.mockReset());
  ocr.streamOcr.mockReset();
  lists.getListImage.mockResolvedValue(photo);
  lists.updateList.mockResolvedValue(undefined);
  lists.releaseList.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GET /api/lists/[id]/ocr', () => {
  it('returns 404 for an unknown list', async () => {
    lists.claimList.mockResolvedValue({ kind: 'not_found' });
    expect((await GET(new Request('http://t'), ctx)).status).toBe(404);
  });

  it('replays the stored transcript for a finished list without running OCR', async () => {
    lists.claimList.mockResolvedValue({ kind: 'done', text: '- a bike' });
    const res = await GET(new Request('http://t'), ctx);
    expect(events(await res.text())).toEqual([['done', { text: '- a bike' }]]);
    expect(ocr.streamOcr).not.toHaveBeenCalled();
  });

  describe('when Elasticsearch fails before the stream starts', () => {
    it('answers with a clean 502, not a bare 500, and never runs OCR', async () => {
      lists.claimList.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:9200'));
      const res = await GET(new Request('http://t'), ctx);
      expect(res.status).toBe(502);
      // The person sees the generic message: the real error (it names a host) stays in the server log.
      expect(await res.json()).toEqual({ error: 'Could not read the list. Please try again.' });
      expect(console.error).toHaveBeenCalled();
      expect(ocr.streamOcr).not.toHaveBeenCalled();
    });

    it('still answers 409 for a list with no photo when marking it failed also fails', async () => {
      lists.claimList.mockResolvedValue(claimed());
      lists.getListImage.mockResolvedValue(null);
      lists.updateList.mockRejectedValue(new Error('update failed'));
      const res = await GET(new Request('http://t'), ctx);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'List has no image' });
    });
  });

  it('fails a claimed list that has no image', async () => {
    lists.claimList.mockResolvedValue(claimed());
    lists.getListImage.mockResolvedValue(null);
    const res = await GET(new Request('http://t'), ctx);
    expect(res.status).toBe(409);
    expect(lists.updateList).toHaveBeenCalledWith('abc', { status: 'failed', error: 'List has no image' });
    expect(ocr.streamOcr).not.toHaveBeenCalled();
  });

  it('only reads the photo once it has claimed the list', async () => {
    lists.claimList.mockResolvedValueOnce({ kind: 'done', text: '- a bike' });
    await GET(new Request('http://t'), ctx);
    expect(lists.getListImage).not.toHaveBeenCalled();

    lists.claimList.mockResolvedValueOnce({ kind: 'not_found' });
    await GET(new Request('http://t'), ctx);
    expect(lists.getListImage).not.toHaveBeenCalled();
  });

  it('fetches the photo by the list ID and sends it to OCR with its content type', async () => {
    lists.claimList.mockResolvedValue(claimed());
    lists.getListImage.mockResolvedValue({ image_data: 'QkJC', image_content_type: 'image/webp' });
    ocr.streamOcr.mockImplementation(deltas('hi'));

    await (await GET(new Request('http://t'), ctx)).text();

    expect(lists.getListImage).toHaveBeenCalledWith('abc');
    expect(ocr.streamOcr.mock.calls[0][0]).toEqual({ base64: 'QkJC', contentType: 'image/webp' });
  });

  it('releases the claim and answers 502 if the photo cannot be read', async () => {
    lists.claimList.mockResolvedValue(claimed());
    lists.getListImage.mockRejectedValue(new Error('es down'));

    // A clean 502 (the browser offers Try again), not a thrown error that surfaces as a bare 500.
    expect((await GET(new Request('http://t'), ctx)).status).toBe(502);

    expect(lists.releaseList).toHaveBeenCalledWith('abc', expect.objectContaining({ seqNo: 6 }));
    expect(ocr.streamOcr).not.toHaveBeenCalled();
  });

  it('streams deltas, then stores the transcript and reports done', async () => {
    lists.claimList.mockResolvedValue(claimed());
    ocr.streamOcr.mockImplementation(deltas('Dear ', 'Santa'));

    const res = await GET(new Request('http://t'), ctx);

    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(events(await res.text())).toEqual([
      ['delta', { text: 'Dear ' }],
      ['delta', { text: 'Santa' }],
      ['done', { text: 'Dear Santa' }],
    ]);
    expect(ocr.streamOcr.mock.calls[0][0]).toEqual({ base64: 'AAAA', contentType: 'image/png' });
    expect(lists.updateList).toHaveBeenCalledWith('abc', { status: 'done', ocr_markdown: 'Dear Santa' });
  });

  it('treats an empty transcript as a failure so the list can be retried', async () => {
    lists.claimList.mockResolvedValue(claimed());
    ocr.streamOcr.mockImplementation(deltas('   '));

    const res = await GET(new Request('http://t'), ctx);
    const out = events(await res.text());

    const last = out.at(-1)!;
    expect(last[0]).toBe('error');
    expect((last[1] as { error: string }).error).toMatch(/No text could be read/);
    expect(lists.updateList).toHaveBeenCalledWith('abc', expect.objectContaining({ status: 'failed' }));
    expect(lists.updateList).not.toHaveBeenCalledWith('abc', expect.objectContaining({ status: 'done' }));
  });

  it('hides the real cause from the client and the stored doc, and logs it', async () => {
    lists.claimList.mockResolvedValue(claimed());
    ocr.streamOcr.mockImplementation(async function* () {
      throw new Error('secret upstream detail');
      yield '';
    });

    const res = await GET(new Request('http://t'), ctx);
    const body = await res.text();

    expect(body).not.toContain('secret upstream detail');
    expect(events(body)[0]).toEqual(['error', { error: 'Could not read the list. Please try again.' }]);
    expect(lists.updateList).toHaveBeenCalledWith('abc', {
      status: 'failed',
      error: 'Could not read the list. Please try again.',
    });
    expect(console.error).toHaveBeenCalled();
  });

  it('releases the list for retry when the client disconnects mid-stream', async () => {
    lists.claimList.mockResolvedValue(claimed());
    ocr.streamOcr.mockImplementation(async function* (_input: unknown, signal: AbortSignal) {
      yield 'Dear ';
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });

    const ac = new AbortController();
    await GET(new Request('http://t', { signal: ac.signal }), ctx);
    await vi.waitFor(() => expect(ocr.streamOcr).toHaveBeenCalled());
    ac.abort();

    await vi.waitFor(() =>
      expect(lists.releaseList).toHaveBeenCalledWith('abc', expect.objectContaining({ seqNo: 6 })),
    );
    expect(lists.updateList).not.toHaveBeenCalledWith('abc', expect.objectContaining({ status: 'failed' }));
  });

  it('waits for another request that is already reading the list, without a second OCR run', async () => {
    vi.useFakeTimers();
    lists.claimList
      .mockResolvedValueOnce({ kind: 'busy' }) // initial claim in the handler
      .mockResolvedValueOnce({ kind: 'busy' }) // first poll
      .mockResolvedValueOnce({ kind: 'done', text: '- a bike' }); // second poll

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(2_500);

    expect(events(await body)).toEqual([['done', { text: '- a bike' }]]);
    expect(ocr.streamOcr).not.toHaveBeenCalled();
  });

  it('takes over if the other request fails while we are waiting', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockResolvedValueOnce(claimed());
    ocr.streamOcr.mockImplementation(deltas('hi'));

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body).at(-1)).toEqual(['done', { text: 'hi' }]);
  });

  it('reports not found if the list disappears while waiting', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockResolvedValueOnce({ kind: 'not_found' });

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body)).toEqual([['error', { error: 'Not found' }]]);
  });

  it('reports a generic error if claiming throws while waiting', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockRejectedValueOnce(new Error('es down'));

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body)[0][0]).toBe('error');
  });

  it('gives up waiting and ends the stream once the deadline passes, without running OCR', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValue({ kind: 'busy' });

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(115_000); // maxDuration (120s) minus the 10s margin is 110s

    expect(await body).toBe('');
    expect(ocr.streamOcr).not.toHaveBeenCalled();
    expect(lists.updateList).not.toHaveBeenCalled();
  });

  it('stops polling when the client disconnects while waiting', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValue({ kind: 'busy' });

    const ac = new AbortController();
    await GET(new Request('http://t', { signal: ac.signal }), ctx);
    await vi.advanceTimersByTimeAsync(1_000);
    ac.abort();
    await vi.advanceTimersByTimeAsync(1_500);
    const callsAfterAbort = lists.claimList.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);

    // The client is gone, so the route has nobody to close the stream for; it just stops polling.
    expect(lists.claimList.mock.calls.length).toBe(callsAfterAbort);
    expect(ocr.streamOcr).not.toHaveBeenCalled();
    expect(lists.releaseList).not.toHaveBeenCalled();
  });

  it('reads the photo after taking over from another request it was waiting on', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockResolvedValueOnce(claimed());
    ocr.streamOcr.mockImplementation(deltas('hi'));

    const res = await GET(new Request('http://t'), ctx);
    expect(lists.getListImage).not.toHaveBeenCalled(); // still waiting, so no photo read yet
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body).at(-1)).toEqual(['done', { text: 'hi' }]);
    expect(lists.getListImage).toHaveBeenCalledTimes(1);
  });

  it('fails the list over SSE if the photo is missing once we take over', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockResolvedValueOnce(claimed());
    lists.getListImage.mockResolvedValue(null);

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body)).toEqual([['error', { error: 'List has no image' }]]);
    expect(lists.updateList).toHaveBeenCalledWith('abc', { status: 'failed', error: 'List has no image' });
    expect(ocr.streamOcr).not.toHaveBeenCalled();
  });

  it('releases the claim if reading the photo throws after taking over', async () => {
    vi.useFakeTimers();
    lists.claimList.mockResolvedValueOnce({ kind: 'busy' }).mockResolvedValueOnce(claimed());
    lists.getListImage.mockRejectedValue(new Error('es down'));

    const res = await GET(new Request('http://t'), ctx);
    const body = res.text();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(events(await body)[0][0]).toBe('error');
    expect(lists.releaseList).toHaveBeenCalledWith('abc', expect.objectContaining({ seqNo: 6 }));
  });
});
