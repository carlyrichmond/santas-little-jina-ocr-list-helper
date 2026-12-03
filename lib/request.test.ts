import { describe, expect, it } from 'vitest';
import { BodyTooLargeError, readTextWithLimit } from './request';

const enc = new TextEncoder();
const post = (body: BodyInit | null) =>
  new Request('http://test/x', { method: 'POST', body, duplex: 'half' } as RequestInit);

/** A body that arrives in `chunks` and records how many were pulled, so a test can see where reading stopped. */
function chunked(chunks: string[]) {
  const pulled = { count: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled.count >= chunks.length) return controller.close();
      controller.enqueue(enc.encode(chunks[pulled.count++]));
    },
    cancel() {
      pulled.cancelled = true;
    },
  });
  return { stream, pulled };
}

describe('readTextWithLimit', () => {
  it('returns the body as text when it is within the cap', async () => {
    expect(await readTextWithLimit(post('{"a":1}'), 100)).toBe('{"a":1}');
  });

  it('returns an empty string when there is no body', async () => {
    expect(await readTextWithLimit(new Request('http://test/x'), 100)).toBe('');
  });

  it('accepts a body of exactly the cap and refuses one byte more', async () => {
    expect(await readTextWithLimit(post('x'.repeat(10)), 10)).toBe('x'.repeat(10));
    await expect(readTextWithLimit(post('x'.repeat(11)), 10)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('puts chunks back together in order, including a multi-byte character split across two chunks', async () => {
    const bytes = enc.encode('né');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 2)); // "n" and the first byte of "é"
        controller.enqueue(bytes.slice(2));
        controller.close();
      },
    });
    expect(await readTextWithLimit(post(stream), 100)).toBe('né');
  });

  it('counts bytes, not characters, so a body of multi-byte characters cannot slip past the cap', async () => {
    await expect(readTextWithLimit(post('é'.repeat(6)), 10)).rejects.toBeInstanceOf(BodyTooLargeError); // 12 bytes
  });

  it('stops reading and cancels the rest at the cap, instead of buffering a body of any size', async () => {
    const { stream, pulled } = chunked(Array.from({ length: 1000 }, () => 'x'.repeat(10)));
    await expect(readTextWithLimit(post(stream), 35)).rejects.toBeInstanceOf(BodyTooLargeError);
    // 4 chunks of 10 bytes pass 35. Reading stopped there: it did not pull the other 996.
    expect(pulled.count).toBeLessThan(10);
    expect(pulled.cancelled).toBe(true);
  });
});
