import { describe, expect, it } from 'vitest';
import { CreateListBody } from './validation';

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
