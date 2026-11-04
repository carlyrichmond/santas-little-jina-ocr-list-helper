import { z } from 'zod';

/** Base64 length cap: roughly 8 MB of image data. */
export const MAX_BASE64_LENGTH = 11_000_000;

export const CreateListBody = z.object({
  childName: z.string().trim().min(1).max(40),
  image: z.object({
    base64: z.string().min(1).max(MAX_BASE64_LENGTH),
    contentType: z.string().regex(/^image\/[a-z0-9.+-]+$/i),
  }),
});

export const PatchListBody = z.object({ ocr_markdown: z.string().max(100_000) });

export type CreateListBody = z.infer<typeof CreateListBody>;
