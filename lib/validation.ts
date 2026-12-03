import { z } from 'zod';

/** Base64 length cap: roughly 8 MB of image data. */
export const MAX_BASE64_LENGTH = 11_000_000;

/** Max raw request body in characters: the image cap plus room for the JSON envelope. */
export const MAX_BODY_LENGTH = MAX_BASE64_LENGTH + 4_096;

/** Allowlist, not `image/*`: serving e.g. image/svg+xml back from our origin would allow stored XSS. */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Standard base64, as `canvas.toDataURL()` and `Buffer.toString('base64')` produce it: padded, no line breaks. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * True if the base64 starts with the signature of the type it claims (JPEG, PNG or WebP). Only the first 12 bytes are
 * decoded. This does not prove the file is a valid image, only that it is not something else with an image label,
 * such as HTML sent as `image/png`.
 */
export function startsLikeImage(base64: string, contentType: (typeof ALLOWED_IMAGE_TYPES)[number]): boolean {
  const head = Buffer.from(base64.slice(0, 16), 'base64');
  switch (contentType) {
    case 'image/jpeg':
      return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP';
  }
}

export const CreateListBody = z.object({
  childName: z.string().trim().min(1).max(40),
  image: z
    .object({
      base64: z.string().min(1).max(MAX_BASE64_LENGTH).regex(BASE64, 'Not valid base64'),
      contentType: z.enum(ALLOWED_IMAGE_TYPES),
    })
    .refine((i) => startsLikeImage(i.base64, i.contentType), {
      message: 'The data is not the type of image it says it is',
      path: ['base64'],
    }),
  source: z.enum(['camera', 'upload']).default('upload'),
});

export const PatchListBody = z.object({ ocr_markdown: z.string().max(100_000) });

/** The transcript the person is looking at when they confirm. Non-blank: there is nothing to store otherwise. */
export const ConfirmListBody = z.object({
  ocr_markdown: z
    .string()
    .max(100_000)
    .refine((t) => t.trim().length > 0),
});

export type CreateListBody = z.infer<typeof CreateListBody>;
