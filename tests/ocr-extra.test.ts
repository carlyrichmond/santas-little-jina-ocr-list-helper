import { describe, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../lib/es', () => ({
  OCR_INFERENCE_ID: '.jina-reader',
  getClient: () => ({ transport: { request } }),
}));

import { createSseParser, extractDelta, OcrStreamError, streamOcr } from '../lib/ocr';

describe('extractDelta edge cases', () => {
  it('returns raw payload when not JSON', () => {
    expect(extractDelta('plain text')).toBe('plain text');
  });
  it('returns empty for empty payload and unknown shape', () => {
    expect(extractDelta('')).toBe('');
    expect(extractDelta('{"foo":1}')).toBe('');
  });
  it('reads delta.content and text', () => {
    expect(extractDelta('{"delta":{"content":"a"}}')).toBe('a');
    expect(extractDelta('{"text":"b"}')).toBe('b');
  });
});

describe('createSseParser edge cases', () => {
  it('handles CRLF and ignores non-data lines', () => {
    const parse = createSseParser();
    expect(parse('event: x\r\ndata: one\r\n\r\n')).toEqual(['one']);
  });
  it('joins multi-line data', () => {
    const parse = createSseParser();
    expect(parse('data: a\ndata: b\n\n')).toEqual(['a\nb']);
  });
});

describe('streamOcr (mocked client)', () => {
  it('yields text deltas and calls the encoded endpoint', async () => {
    const enc = new TextEncoder();
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dear "}\n\ndata: {"content":"Santa"}\n\n');
        yield enc.encode('data: [DONE]\n\n');
      })(),
    );
    const out: string[] = [];
    for await (const t of streamOcr({ base64: 'AAAA', contentType: 'image/png' })) out.push(t);
    expect(out.join('')).toBe('Dear Santa');
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/_inference/document_extraction/.jina-reader/_stream',
    });
    expect(request.mock.calls[0][1]).toMatchObject({ asStream: true });
  });

  it('flushes a final event that has no trailing blank line', async () => {
    const enc = new TextEncoder();
    request.mockResolvedValue(
      (async function* () {
        yield enc.encode('data: {"content":"Dear "}\n\ndata: {"content":"Santa"}');
      })(),
    );
    const out: string[] = [];
    for await (const t of streamOcr({ base64: 'AAAA', contentType: 'image/png' })) out.push(t);
    expect(out.join('')).toBe('Dear Santa');
  });

  it('passes the abort signal to the client', async () => {
    request.mockResolvedValue((async function* () {})());
    const ac = new AbortController();
    for await (const _ of streamOcr({ base64: 'AAAA', contentType: 'image/png' }, ac.signal)) void _;
    expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ asStream: true, signal: ac.signal });
  });
});

describe('mid-stream errors', () => {
  it('throws instead of returning an empty delta', () => {
    expect(() => extractDelta('{"error":{"reason":"boom"}}')).toThrow(OcrStreamError);
    expect(() => extractDelta('{"error":"nope"}')).toThrow('nope');
  });
});
