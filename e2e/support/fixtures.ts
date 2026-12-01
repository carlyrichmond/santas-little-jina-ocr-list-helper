import type { Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';

/** CRC32 for PNG chunks. */
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/**
 * Makes a solid-colour PNG of any size, with no image library. A big one is real pixel data to decode and scale in
 * the browser, so the resize in `prepareImage` is exercised for real. `color` is [r, g, b].
 */
export function solidPng(width: number, height: number, color: [number, number, number] = [200, 30, 30]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(color, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A small valid image for the happy path. */
export const smallLetter = () => ({ name: 'letter.png', mimeType: 'image/png', buffer: solidPng(300, 200) });

/**
 * A real JPEG whose EXIF says "rotate me", the way a phone photo taken in portrait does. The pixels are landscape,
 * `width` x `height`, red on the left half and blue on the right half. With orientation 6 a browser shows it rotated
 * a quarter turn clockwise: portrait, red on top and blue at the bottom.
 *
 * The browser draws and encodes the pixels (there is no JPEG encoder in Node), and this adds the EXIF segment.
 */
export async function exifJpeg(page: Page, width: number, height: number, orientation: number): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#dc1e1e';
      ctx.fillRect(0, 0, width / 2, height);
      ctx.fillStyle = '#1e1edc';
      ctx.fillRect(width / 2, 0, width / 2, height);
      return canvas.toDataURL('image/jpeg', 0.95);
    },
    { width, height },
  );
  const jpeg = Buffer.from(dataUrl.split(',')[1], 'base64');
  // APP1 "Exif" segment: a big-endian TIFF header, then one IFD entry, Orientation (0x0112), type SHORT, count 1.
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // header, IFD at offset 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00, // Orientation = value
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(body.length + 2);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), length, body, jpeg.subarray(2)]);
}
