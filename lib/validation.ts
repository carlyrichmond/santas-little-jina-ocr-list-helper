import { z } from 'zod';

/** Base64 length cap: roughly 8 MB of image data. */
export const MAX_BASE64_LENGTH = 11_000_000;

/** Max raw request body in characters: the image cap plus room for the JSON envelope. */
export const MAX_BODY_LENGTH = MAX_BASE64_LENGTH + 4_096;

/** Allowlist, not `image/*`: serving e.g. image/svg+xml back from our origin would allow stored XSS. */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const CreateListBody = z.object({
  childName: z.string().trim().min(1).max(40),
  image: z.object({
    base64: z.string().min(1).max(MAX_BASE64_LENGTH),
    contentType: z.enum(ALLOWED_IMAGE_TYPES),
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
