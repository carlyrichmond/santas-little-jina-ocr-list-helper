import { NextResponse } from 'next/server';
import { upstreamError } from '@/lib/api';
import { confirmList } from '@/lib/lists';
import { ConfirmListBody } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Confirms the transcript and stores it for search. This is the only route that embeds anything.
 *
 * A 409 has three causes the person must be told apart, so each carries a `code` next to its message: `changed` (the
 * text on screen is no longer the stored transcript, so only a reload helps), `conflict` (it changed during the
 * request, so trying again is right) and `not_ready` (the list is not finished being read).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // The text the person is looking at: confirming is bound to it, so a stale tab can't confirm newer text.
  const parsed = ConfirmListBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  try {
    const result = await confirmList(id, parsed.data.ocr_markdown);
    switch (result.kind) {
      case 'confirmed':
      case 'already_confirmed':
        return NextResponse.json({ confirmed_at: result.confirmed_at });
      case 'not_found':
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
      case 'not_ready':
        return NextResponse.json({ error: 'The list is not ready to confirm', code: 'not_ready' }, { status: 409 });
      case 'changed':
        return NextResponse.json(
          {
            error: 'The transcript has changed since you loaded it. Reload the page to see the latest text.',
            code: 'changed',
          },
          { status: 409 },
        );
      case 'conflict':
        return NextResponse.json(
          { error: 'The transcript changed while confirming. Please try again.', code: 'conflict' },
          { status: 409 },
        );
    }
  } catch (e) {
    return upstreamError('Confirming list failed', e, 'Could not store the transcript for search. Please try again.');
  }
}
