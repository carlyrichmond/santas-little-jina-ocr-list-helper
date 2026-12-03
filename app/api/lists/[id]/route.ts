import { NextResponse } from 'next/server';
import { upstreamError } from '@/lib/api';
import { getList, saveTranscript } from '@/lib/lists';
import { PatchListBody } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const list = await getList(id);
    return list ? NextResponse.json(list) : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (e) {
    return upstreamError('Reading the list failed', e, 'Could not load the list. Please try again.');
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = PatchListBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  try {
    const list = await getList(id);
    if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // Edits during OCR would be overwritten when the run finishes.
    if (list.status !== 'done') {
      return NextResponse.json({ error: 'The list is still being read' }, { status: 409 });
    }

    // Also un-confirms the list and drops its stored embedding: the confirmed text is no longer the transcript.
    await saveTranscript(id, parsed.data.ocr_markdown);
    return NextResponse.json({ ok: true });
  } catch (e) {
    // E.g. an index created before the confirm fields existed.
    return upstreamError('Saving transcript failed', e, 'Could not save your edits. Please try again.');
  }
}
