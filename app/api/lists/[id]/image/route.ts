import { NextResponse } from 'next/server';
import { getListWithImage } from '@/lib/lists';
import { ALLOWED_IMAGE_TYPES } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const list = await getListWithImage(id);
  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (!list.image_data) return NextResponse.json({ error: 'No image' }, { status: 404 });

  // Never echo a stored type we don't recognise (e.g. legacy svg/html rows): serve it as an opaque download.
  const known = (ALLOWED_IMAGE_TYPES as readonly string[]).includes(list.image_content_type ?? '');
  return new Response(Buffer.from(list.image_data, 'base64'), {
    headers: {
      'Content-Type': known ? (list.image_content_type as string) : 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
