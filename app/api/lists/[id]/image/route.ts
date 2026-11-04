import { NextResponse } from 'next/server';
import { getListWithImage } from '@/lib/lists';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const list = await getListWithImage(id);
  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (!list.image_data) return NextResponse.json({ error: 'No image' }, { status: 404 });

  return new Response(Buffer.from(list.image_data, 'base64'), {
    headers: {
      'Content-Type': list.image_content_type ?? 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
