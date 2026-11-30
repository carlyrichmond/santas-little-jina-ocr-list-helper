/**
 * Live contract test for document_extraction. Opt-in: `npm run test:integration`.
 *
 * The only test that checks the request and stream shapes in lib/ocr.ts against a real endpoint.
 * Provide a photo of handwriting via OCR_FIXTURE=/path/to/list.jpg (or .png).
 */
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { streamOcr } from '@/lib/ocr';

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const fixture = process.env.OCR_FIXTURE;
const enabled = process.env.ES_INTEGRATION === '1' && !!fixture;

describe.skipIf(!enabled)('document_extraction (live cluster)', () => {
  it('transcribes a handwritten list into non-empty text', async () => {
    const base64 = readFileSync(fixture!).toString('base64');
    const contentType = MIME_TYPES[extname(fixture!).toLowerCase()];
    if (!contentType) throw new Error(`OCR_FIXTURE must be one of ${Object.keys(MIME_TYPES).join(', ')}`);
    let text = '';
    for await (const delta of streamOcr({ base64, contentType })) text += delta;

    expect(text.trim().length).toBeGreaterThan(0);
  }, 120_000);
});
