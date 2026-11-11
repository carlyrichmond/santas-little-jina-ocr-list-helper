import { getClient, OCR_INFERENCE_ID } from './es';

export interface OcrInput {
  base64: string;
  contentType: string;
}

/**
 * Builds the request body for an OCR inference call. 
 * The input is an image in base64 format. 
 * The output is a JSON object with the appropriate structure for the Elasticsearch inference API.
 */
export function buildOcrBody(input: OcrInput) {
  return { input: { type: 'image', base64: input.base64 } };
}

export class OcrStreamError extends Error {}

/** Pulls text out of one SSE `data:` payload. Shape is unconfirmed, so be tolerant. */
export function extractDelta(payload: string): string {
  if (!payload || payload === '[DONE]') return '';
  try {
    const json = JSON.parse(payload);
    // A mid-stream error payload must fail the run, not become an empty transcript.
    if (json.error) {
      const detail = typeof json.error === 'string' ? json.error : (json.error.reason ?? json.error.message);
      throw new OcrStreamError(detail ?? 'OCR stream reported an error');
    }
    return (
      json.delta?.content ??
      json.choices?.[0]?.delta?.content ??
      json.content ??
      json.text ??
      ''
    );
  } catch (e) {
    if (e instanceof OcrStreamError) throw e;
    return payload;
  }
}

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
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n'),
      )
      .filter(Boolean);
  };
}

export async function* streamOcr(input: OcrInput, signal?: AbortSignal): AsyncGenerator<string> {
  const stream = await getClient().transport.request(
    {
      method: 'POST',
      path: `/_inference/document_extraction/${encodeURIComponent(OCR_INFERENCE_ID)}/_stream`,
      body: buildOcrBody(input),
    },
    { asStream: true, signal },
  );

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
