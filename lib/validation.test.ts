import { describe, expect, it } from 'vitest';
import { ConfirmListBody, CreateListBody, startsLikeImage } from './validation';

/** The first bytes of each format, padded to a whole number of base64 characters. */
const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const WEBP = b64([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

const image = { base64: JPEG, contentType: 'image/jpeg' };

describe('CreateListBody', () => {
  it('accepts a name and an image', () => {
    expect(CreateListBody.safeParse({ childName: 'Emma', image }).success).toBe(true);
  });

  it('rejects a missing image, non-image content types and empty names', () => {
    expect(CreateListBody.safeParse({ childName: 'Emma' }).success).toBe(false);
    expect(CreateListBody.safeParse({ childName: 'Emma', image: { ...image, contentType: 'text/html' } }).success).toBe(
      false,
    );
    expect(CreateListBody.safeParse({ childName: ' ', image }).success).toBe(false);
  });

  it('rejects script-capable image types such as SVG', () => {
    expect(
      CreateListBody.safeParse({ childName: 'Emma', image: { ...image, contentType: 'image/svg+xml' } }).success,
    ).toBe(false);
  });

  it('defaults source to upload and accepts camera', () => {
    expect(CreateListBody.parse({ childName: 'Emma', image }).source).toBe('upload');
    expect(CreateListBody.parse({ childName: 'Emma', image, source: 'camera' }).source).toBe('camera');
  });
});

describe('the image is checked, not just labelled', () => {
  const parse = (base64: string, contentType: string) =>
    CreateListBody.safeParse({ childName: 'Emma', image: { base64, contentType } });

  it('accepts a JPEG, a PNG and a WebP that start like their type', () => {
    expect(parse(JPEG, 'image/jpeg').success).toBe(true);
    expect(parse(PNG, 'image/png').success).toBe(true);
    expect(parse(WEBP, 'image/webp').success).toBe(true);
  });

  it('rejects data that is not the type it says it is, such as HTML sent as image/png', () => {
    expect(parse(Buffer.from('<html><script>alert(1)</script></html>').toString('base64'), 'image/png').success).toBe(
      false,
    );
    expect(parse(PNG, 'image/jpeg').success).toBe(false);
    expect(parse(JPEG, 'image/webp').success).toBe(false);
  });

  it('rejects a WebP that is only a RIFF container for something else', () => {
    const wave = b64([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
    expect(parse(wave, 'image/webp').success).toBe(false);
  });

  it.each([
    ['characters outside base64', 'AAAA!!!!'],
    ['line breaks in the middle', `${JPEG.slice(0, 4)}\n${JPEG.slice(4)}`],
    ['a data: URL prefix', `data:image/jpeg;base64,${JPEG}`],
    ['URL-safe base64', JPEG.replace(/\+/g, '-').replace(/\//g, '_') + '-'],
    ['padding in the middle', `AA==${JPEG}`],
  ])('rejects %s', (_label, base64) => {
    expect(parse(base64, 'image/jpeg').success).toBe(false);
  });

  it('startsLikeImage reads only the start, so a short or empty string never throws', () => {
    expect(startsLikeImage('', 'image/png')).toBe(false);
    expect(startsLikeImage('/9j/', 'image/jpeg')).toBe(true); // ff d8 ff
    expect(startsLikeImage('/9', 'image/jpeg')).toBe(false);
  });
});

describe('ConfirmListBody', () => {
  it('accepts the transcript as displayed, keeping it exactly as sent', () => {
    expect(ConfirmListBody.parse({ ocr_markdown: '- a bike\n' }).ocr_markdown).toBe('- a bike\n');
    expect(ConfirmListBody.safeParse({ ocr_markdown: 'x'.repeat(100_000) }).success).toBe(true);
  });

  it.each([
    ['a missing field', {}],
    ['a non-string', { ocr_markdown: 5 }],
    ['null', { ocr_markdown: null }],
    ['an empty string', { ocr_markdown: '' }],
    ['whitespace only', { ocr_markdown: ' \n\t ' }],
    ['over 100000 characters', { ocr_markdown: 'x'.repeat(100_001) }],
    ['no body at all', null],
  ])('rejects %s', (_why, body) => {
    expect(ConfirmListBody.safeParse(body).success).toBe(false);
  });
});
