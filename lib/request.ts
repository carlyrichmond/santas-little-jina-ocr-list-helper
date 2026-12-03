/** Thrown by `readTextWithLimit` when the body is larger than the cap. */
export class BodyTooLargeError extends Error {}

/**
 * Reads a request body as text, but never holds more than `maxBytes` of it. `Content-Length` can be absent (a chunked
 * request) or wrong, so it cannot be the only guard: `request.text()` would buffer a body of any size before anything
 * could check it. This counts bytes as they arrive and stops reading, and cancels the rest, at the cap.
 */
export async function readTextWithLimit(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError(`The request body is over ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}
