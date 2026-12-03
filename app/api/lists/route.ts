import { NextResponse } from 'next/server';
import { upstreamError } from '@/lib/api';
import { createList, recentLists } from '@/lib/lists';
import { BodyTooLargeError, readTextWithLimit } from '@/lib/request';
import { CreateListBody, MAX_BODY_LENGTH } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await recentLists(10));
  } catch (e) {
    return upstreamError('Listing the lists failed', e, 'Could not load the lists. Please try again.');
  }
}

export async function POST(request: Request) {
  // Reject an oversized body from its declared length before reading any of it. That header can be absent (a chunked
  // request) or wrong, so the read itself is also capped: it stops at the limit instead of buffering the whole body.
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_LENGTH) return NextResponse.json({ error: 'Image is too large' }, { status: 413 });

  let json: unknown;
  try {
    json = JSON.parse(await readTextWithLimit(request, MAX_BODY_LENGTH));
  } catch (e) {
    if (e instanceof BodyTooLargeError) return NextResponse.json({ error: 'Image is too large' }, { status: 413 });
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

  try {
    const id = await createList(
      { child_name: childName, source },
      { image_data: image.base64, image_content_type: image.contentType },
    );
    return NextResponse.json({ id, listUrl: `/lists/${id}` }, { status: 201 });
  } catch (e) {
    return upstreamError('Saving the list failed', e, 'Could not save the list. Please try again.');
  }
}
