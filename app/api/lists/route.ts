import { NextResponse } from 'next/server';
import { createList, recentLists } from '@/lib/lists';
import { CreateListBody, MAX_BODY_LENGTH } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(await recentLists(10));
}

export async function POST(request: Request) {
  // Reject oversized bodies before buffering them (Content-Length can be absent or wrong, so re-check below).
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_LENGTH) return NextResponse.json({ error: 'Image is too large' }, { status: 413 });

  let json: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_LENGTH) return NextResponse.json({ error: 'Image is too large' }, { status: 413 });
    json = JSON.parse(raw);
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
  const { childName, image, source } = parsed.data;

  const id = await createList({
    child_name: childName,
    source,
    image_data: image.base64,
    image_content_type: image.contentType,
  });
  return NextResponse.json({ id, listUrl: `/lists/${id}` }, { status: 201 });
}
