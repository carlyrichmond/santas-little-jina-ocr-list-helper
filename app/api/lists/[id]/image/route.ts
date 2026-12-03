import { NextResponse } from 'next/server';
import { upstreamError } from '@/lib/api';
import { getListImage } from '@/lib/lists';
import { ALLOWED_IMAGE_TYPES } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let image;
  try {
    image = await getListImage(id);
  } catch (e) {
    return upstreamError('Reading the photo failed', e, 'Could not load the photo. Please try again.');
  }
  if (!image?.image_data) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // `?? ''` guards a stored document with no type: it is then not "known" and is served as a download.
  // Never echo a stored type we don't recognise (e.g. legacy svg/html rows): serve it as an opaque download.
  const known = (ALLOWED_IMAGE_TYPES as readonly string[]).includes(image.image_content_type ?? '');
  return new Response(Buffer.from(image.image_data, 'base64'), {
    headers: {
      'Content-Type': known ? image.image_content_type : 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
