import { getClient, OCR_INFERENCE_ID } from './es';

export interface OcrInput {
  base64: string;
  contentType: string;
}

/**
 * Builds the request body for a `document_extraction` call. `input` is an array of items, each
 * holding a `content` object. Images go in as a base64 data URI. Confirmed against a live
 * `.jina-reader` endpoint: any other shape (e.g. a bare `input` object) is rejected with
 * "[DocumentExtractionRequest] failed to parse field [input]".
 */
export function buildOcrBody(input: OcrInput) {
  return {
    input: [
      {
        content: {
          type: 'image',
          format: 'base64',
          value: `data:${input.contentType};base64,${input.base64}`,
        },
      },
    ],
  };
}

export class OcrStreamError extends Error {}

/**
 * Pulls the Markdown out of one SSE `data:` payload. A successful frame looks like
 * `{"document_extraction":[{"content":"...","format":"markdown","metadata":{...}}]}`, and the
 * stream ends with `[DONE]`. A frame in any other shape throws, so a change to this technical
 * preview API shows up as a clear error (logged server-side) instead of an empty transcript.
 */
export function extractDelta(payload: string): string {
  if (!payload || payload === '[DONE]') return '';

  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    throw new OcrStreamError(`Unexpected non-JSON frame from the OCR stream: ${preview(payload)}`);
  }

  const frame = json as { error?: unknown; document_extraction?: unknown } | null;
  // A mid-stream error payload must fail the run, not become an empty transcript.
  if (frame && typeof frame === 'object' && 'error' in frame && frame.error) {
    const error = frame.error as string | { reason?: string; message?: string };
    const detail = typeof error === 'string' ? error : (error.reason ?? error.message);
    throw new OcrStreamError(detail ?? 'OCR stream reported an error');
  }
  if (!frame || !Array.isArray(frame.document_extraction)) {
    throw new OcrStreamError(`Unexpected frame shape from the OCR stream: ${preview(payload)}`);
  }
  return frame.document_extraction
    .map((doc: { content?: unknown }) => (typeof doc?.content === 'string' ? doc.content : ''))
    .filter(Boolean)
    .join('\n\n');
}

/** Reads at most `limit` characters of an error body, then stops reading, so a huge body cannot be pulled into memory. */
async function readText(stream: unknown, limit = 2_000): Promise<string> {
  let text = '';
  const decoder = new TextDecoder();
  for await (const chunk of stream as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length >= limit) break;
  }
  return text.slice(0, limit);
}

const preview = (payload: string) => (payload.length > 200 ? `${payload.slice(0, 200)}…` : payload);

/** Splits a streamed SSE body into complete `data:` payloads, carrying partial lines over. */
export function createSseParser() {
  let buffer = '';
  return (chunk: string): string[] => {
    buffer += chunk;
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    return events
      .map((event) =>
        event
          .split(/\r?\n/)
          // The service can start an event with a BOM; without stripping it a `data:` line would be dropped.
          .map((line) => line.replace(/^\uFEFF/, ''))
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n'),
      )
      .filter(Boolean);
  };
}

export async function* streamOcr(input: OcrInput, signal?: AbortSignal): AsyncGenerator<string> {
  // `asStream` hands back the raw body and does NOT throw on an error status, so `meta` is needed to see the status.
  // Without it a 4xx/5xx JSON error body has no `data:` lines, parses to nothing, and surfaces as an empty transcript
  // ("try a clearer photo") instead of as the failure it is.
  const { body: stream, statusCode } = await getClient().transport.request(
    {
      method: 'POST',
      path: `/_inference/document_extraction/${encodeURIComponent(OCR_INFERENCE_ID)}/_stream`,
      body: buildOcrBody(input),
    },
    { asStream: true, meta: true, signal },
  );
  if (statusCode !== undefined && statusCode >= 400) {
    throw new OcrStreamError(`The OCR endpoint answered ${statusCode}: ${preview(await readText(stream))}`);
  }

  const parse = createSseParser();
  const decoder = new TextDecoder();
  for await (const chunk of stream as AsyncIterable<Uint8Array>) {
    for (const payload of parse(decoder.decode(chunk, { stream: true }))) {
      const text = extractDelta(payload);
      if (text) yield text;
    }
  }
  // Flush the decoder and terminate a final event that arrived without a trailing blank line.
  for (const payload of parse(`${decoder.decode()}\n\n`)) {
    const text = extractDelta(payload);
    if (text) yield text;
  }
}
