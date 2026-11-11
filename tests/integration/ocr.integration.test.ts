/**
 * Live contract test for document_extraction. Opt-in: `npm run test:integration`.
 *
 * This is the only test that can confirm (or disprove) the request and stream shapes guessed in
 * lib/ocr.ts. Provide a photo of handwriting via OCR_FIXTURE=/path/to/list.jpg.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { streamOcr } from '@/lib/ocr';

const fixture = process.env.OCR_FIXTURE;
const enabled = process.env.ES_INTEGRATION === '1' && !!fixture;

describe.skipIf(!enabled)('document_extraction (live cluster)', () => {
  it('transcribes a handwritten list into non-empty text', async () => {
    const base64 = readFileSync(fixture!).toString('base64');
    let text = '';
    for await (const delta of streamOcr({ base64, contentType: 'image/jpeg' })) text += delta;

    expect(text.trim().length).toBeGreaterThan(0);
  }, 120_000);
});
