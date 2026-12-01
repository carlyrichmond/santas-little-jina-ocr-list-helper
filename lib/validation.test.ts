import { describe, expect, it } from 'vitest';
import { ConfirmListBody, CreateListBody } from './validation';

const image = { base64: 'AAAA', contentType: 'image/jpeg' };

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
