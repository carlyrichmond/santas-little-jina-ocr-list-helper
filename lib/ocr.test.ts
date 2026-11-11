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

describe('buildOcrBody', () => {
  it('sends the image as base64', () => {
    expect(buildOcrBody({ base64: 'AAAA', contentType: 'image/jpeg' })).toEqual({
      input: { type: 'image', base64: 'AAAA' },
    });
  });
});

describe('createSseParser', () => {
  it('emits complete events and carries partial ones over', () => {
    const parse = createSseParser();
    expect(parse('data: {"content":"Dear ')).toEqual([]);
    expect(parse('Santa"}\n\ndata: [DONE]\n\n')).toEqual(['{"content":"Dear Santa"}', '[DONE]']);
  });

  it('handles CRLF and ignores non-data lines', () => {
    const parse = createSseParser();
    expect(parse('event: x\r\ndata: one\r\n\r\n')).toEqual(['one']);
  });

  it('joins multi-line data', () => {
    const parse = createSseParser();
    expect(parse('data: a\ndata: b\n\n')).toEqual(['a\nb']);
  });
});

describe('extractDelta', () => {
  it('reads known shapes and ignores DONE', () => {
    expect(extractDelta('{"choices":[{"delta":{"content":"hi"}}]}')).toBe('hi');
    expect(extractDelta('{"content":"yo"}')).toBe('yo');
    expect(extractDelta('[DONE]')).toBe('');
  });

  it('reads delta.content and text', () => {
    expect(extractDelta('{"delta":{"content":"a"}}')).toBe('a');
    expect(extractDelta('{"text":"b"}')).toBe('b');
  });

  it('returns raw payload when not JSON', () => {
    expect(extractDelta('plain text')).toBe('plain text');
  });

  it('returns empty for empty payload and unknown shape', () => {
    expect(extractDelta('')).toBe('');
    expect(extractDelta('{"foo":1}')).toBe('');
  });

  it('throws on a mid-stream error instead of returning an empty delta', () => {
    expect(() => extractDelta('{"error":{"reason":"boom"}}')).toThrow(OcrStreamError);
    expect(() => extractDelta('{"error":{"message":"bad"}}')).toThrow('bad');
    expect(() => extractDelta('{"error":"nope"}')).toThrow('nope');
    expect(() => extractDelta('{"error":{}}')).toThrow('OCR stream reported an error');
  });
});

describe('streamOcr (mocked client)', () => {
  beforeEach(() => request.mockReset());

  it('yields text deltas and calls the encoded endpoint', async () => {
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dear "}\n\ndata: {"content":"Santa"}\n\n');
        yield enc.encode('data: [DONE]\n\n');
      })(),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/_inference/document_extraction/.jina-reader/_stream',
    });
    expect(request.mock.calls[0][1]).toMatchObject({ asStream: true });
  });

  it('reassembles an event split across chunks', async () => {
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dea');
        yield enc.encode('r Santa"}\n\n');
      })(),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
  });

  it('flushes a final event that has no trailing blank line', async () => {
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dear "}\n\ndata: {"content":"Santa"}');
      })(),
    );
    expect(await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).toBe('Dear Santa');
  });

  it('passes the abort signal to the client', async () => {
    request.mockResolvedValue((async function* () {})());
    const ac = new AbortController();
    await collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }, ac.signal));
    expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ asStream: true, signal: ac.signal });
  });

  it('fails the run when the stream carries an error payload', async () => {
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dear "}\n\ndata: {"error":{"reason":"model overloaded"}}\n\n');
      })(),
    );
    await expect(collect(streamOcr({ base64: 'AAAA', contentType: 'image/png' }))).rejects.toThrow(
      'model overloaded',
    );
  });
});
