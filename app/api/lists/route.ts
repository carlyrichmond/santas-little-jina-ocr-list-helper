import { NextResponse } from 'next/server';
import { createList, recentLists } from '@/lib/lists';
import { CreateListBody } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(await recentLists(10));
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = CreateListBody.safeParse(json);
  if (!parsed.success) {
    const tooBig = parsed.error.issues.some((i) => i.code === 'too_big' && i.path[0] === 'image');
    return NextResponse.json(
      { error: tooBig ? 'Image is too large' : 'Invalid request', details: parsed.error.issues },
      { status: tooBig ? 413 : 400 },
    );
  }
  const { childName, image } = parsed.data;

  const id = await createList({
    child_name: childName,
    source: 'upload',
    image_data: image.base64,
    image_content_type: image.contentType,
  });
  return NextResponse.json({ id, listUrl: `/lists/${id}` }, { status: 201 });
}
