import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('./es', () => ({
  OCR_INFERENCE_ID: '.jina-reader',
  getClient: () => ({ transport: { request } }),
}));

import { buildOcrBody, createSseParser, extractDelta, OcrStreamError, streamOcr } from './ocr';

const enc = new TextEncoder();

async function collect(gen: AsyncGenerator<string>) {
  const out: string[] = [];
  for await (const t of gen) out.push(t);
  return out.join('');
}

/** A successful frame, as captured from a live `.jina-reader` endpoint. */
const frame = (content: string) =>
  `data: ${JSON.stringify({ document_extraction: [{ content, format: 'markdown', metadata: { title: 'document.png' } }] })}\n\n`;

describe('buildOcrBody', () => {
  it('sends the image as an input array item with a base64 data URI', () => {
    expect(buildOcrBody({ base64: 'AAAA', contentType: 'image/jpeg' })).toEqual({
      input: [{ content: { type: 'image', format: 'base64', value: 'data:image/jpeg;base64,AAAA' } }],
    });
  });

  it('uses the content type of the image in the data URI', () => {
    const body = buildOcrBody({ base64: 'AAAA', contentType: 'image/png' });
    expect(body.input[0].content.value).toBe('data:image/png;base64,AAAA');
  });

  it('is not the old single-object shape the endpoint rejected', () => {
    const body = buildOcrBody({ base64: 'AAAA', contentType: 'image/jpeg' });
    expect(Array.isArray(body.input)).toBe(true);
    expect(body.input[0]).not.toHaveProperty('type');
    expect(body.input[0].content).not.toHaveProperty('base64');
  });
});

describe('createSseParser', () => {
  it('emits complete events and carries partial ones over', () => {
    const parse = createSseParser();
    expect(parse('data: {"a":"Dear ')).toEqual([]);
    expect(parse('Santa"}\n\ndata: [DONE]\n\n')).toEqual(['{"a":"Dear Santa"}', '[DONE]']);
  });

  it('handles CRLF and ignores non-data lines', () => {
    const parse = createSseParser();
    expect(parse('event: x\r\ndata: one\r\n\r\n')).toEqual(['one']);
  });

  it('keeps a data line that follows a BOM at the start of an event', () => {
    const parse = createSseParser();
    expect(parse('event: message\ndata: one\n\n\uFEFFdata: two\n\n')).toEqual(['one', 'two']);
  });

  it('parses the stream the live endpoint sends (BOM before the DONE event)', () => {
    const parse = createSseParser();
    const live = `event: message\n${frame('hi')}\uFEFFevent: message\ndata: [DONE]\n\n`;
    expect(parse(live).map((p) => extractDelta(p))).toEqual(['hi', '']);
  });

  it('joins multi-line data', () => {
    const parse = createSseParser();
    expect(parse('data: a\ndata: b\n\n')).toEqual(['a\nb']);
  });
});

describe('extractDelta', () => {
  const live =
    '{"document_extraction":[{"content":"Dear Santa,  \\nI would like:  \\n1. a red bike","format":"markdown","metadata":{"title":"document.png"}}]}';

  it('reads the Markdown from a real document_extraction frame', () => {
    expect(extractDelta(live)).toBe('Dear Santa,  \nI would like:  \n1. a red bike');
  });

  it('joins several documents with a blank line', () => {
    const two = JSON.stringify({ document_extraction: [{ content: 'one' }, { content: 'two' }] });
    expect(extractDelta(two)).toBe('one\n\ntwo');
  });

  it('ignores documents without text content', () => {
    const mixed = JSON.stringify({ document_extraction: [{ content: '' }, { metadata: {} }, { content: 'kept' }] });
    expect(extractDelta(mixed)).toBe('kept');
  });

  it('returns empty for DONE and empty payloads', () => {
    expect(extractDelta('[DONE]')).toBe('');
    expect(extractDelta('')).toBe('');
  });

  it('returns empty for a valid frame whose content is empty (a blank image)', () => {
    expect(extractDelta('{"document_extraction":[{"content":"","format":"markdown"}]}')).toBe('');
  });

  it('throws on a frame in an unrecognised shape rather than silently dropping it', () => {
    for (const payload of ['{"foo":1}', '{"document_extraction":"nope"}', '{"text":"hi"}', 'null', '[]', '42']) {
      expect(() => extractDelta(payload), payload).toThrow(OcrStreamError);
      expect(() => extractDelta(payload), payload).toThrow(/Unexpected frame shape/);
    }
  });

  it('throws on a non-JSON frame and includes it in the message for the server log', () => {
    expect(() => extractDelta('plain text')).toThrow(/Unexpected non-JSON frame.*plain text/);
  });

  it('truncates a very long unexpected payload in the error message', () => {
    expect(() => extractDelta(`{"x":"${'a'.repeat(500)}"}`)).toThrow(/…$/);
  });

  it('throws on a mid-stream error instead of returning an empty delta', () => {
    expect(() => extractDelta('{"error":{"reason":"boom"}}')).toThrow(OcrStreamError);
    expect(() => extractDelta('{"error":{"message":"bad"}}')).toThrow('bad');
    expect(() => extractDelta('{"error":"nope"}')).toThrow('nope');
    expect(() => extractDelta('{"error":{}}')).toThrow('OCR stream reported an error');
  });

  it('surfaces the real parse error the endpoint returns for a malformed request', () => {
    const real =
      '{"error":{"root_cause":[],"type":"x_content_parse_exception","reason":"[1:18] [DocumentExtractionRequest] failed to parse field [input]"},"status":400}';
    expect(() => extractDelta(real)).toThrow('failed to parse field [input]');
  });
});

/** What `transport.request` resolves to with `{ asStream: true, meta: true }`. */
const ok = (body: AsyncIterable<Uint8Array>, statusCode = 200) => ({ body, statusCode });

describe('streamOcr (mocked client)', () => {
  beforeEach(() => request.mockReset());

  it('sends the document_extraction request body and calls the encoded endpoint', async () => {
    request.mockResolvedValue(
      ok(
        (async function* () {
          yield enc.encode(`${frame('Dear ')}${frame('Santa')}`);
          yield enc.encode('data: [DONE]\n\n');
        })(),
      ),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/_inference/document_extraction/.jina-reader/_stream',
      body: { input: [{ content: { type: 'image', format: 'base64', value: 'data:image/png;base64,AAAA' } }] },
    });
    expect(request.mock.calls[0][1]).toMatchObject({ asStream: true, meta: true });
  });

  it('reassembles an event split across chunks', async () => {
    request.mockResolvedValue(
      ok(
        (async function* () {
          const whole = frame('Dear Santa');
          yield enc.encode(whole.slice(0, 40));
          yield enc.encode(whole.slice(40));
        })(),
      ),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
  });

  it('flushes a final event that has no trailing blank line', async () => {
    request.mockResolvedValue(
      ok(
        (async function* () {
          yield enc.encode(`${frame('Dear ')}${frame('Santa').trimEnd()}`);
        })(),
      ),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
  });

  it('passes the abort signal to the client', async () => {
    request.mockResolvedValue(ok((async function* () {})()));
    const ac = new AbortController();
    await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }, ac.signal));
    expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ asStream: true, signal: ac.signal });
  });

  it('fails the run when the stream carries an error payload', async () => {
    request.mockResolvedValue(
      ok(
        (async function* () {
          yield enc.encode(`${frame('Dear ')}data: {"error":{"reason":"model overloaded"}}\n\n`);
        })(),
      ),
    );
    await expect(collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).rejects.toThrow('model overloaded');
  });

  it.each([400, 429, 500, 503])(
    'fails the run when the endpoint answers %i, instead of an empty transcript',
    async (status) => {
      request.mockResolvedValue(
        ok(
          (async function* () {
            yield enc.encode(
              '{"error":{"type":"inference_exception","reason":"quota exceeded"},"status":' + status + '}',
            );
          })(),
          status,
        ),
      );
      await expect(collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).rejects.toThrow(
        new RegExp(`answered ${status}.*quota exceeded`),
      );
    },
  );

  it('stops reading an enormous error body instead of pulling all of it in', async () => {
    let chunksRead = 0;
    request.mockResolvedValue(
      ok(
        (async function* () {
          for (let i = 0; i < 1000; i++) {
            chunksRead++;
            yield enc.encode('x'.repeat(1000));
          }
        })(),
        500,
      ),
    );
    await expect(collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).rejects.toThrow('answered 500');
    expect(chunksRead).toBeLessThan(10);
  });
});
