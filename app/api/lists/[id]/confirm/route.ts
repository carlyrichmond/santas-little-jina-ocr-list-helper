import { NextResponse } from 'next/server';
import { confirmList } from '@/lib/lists';
import { ConfirmListBody } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Confirms the transcript and stores it for search. This is the only route that embeds anything. */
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
        return NextResponse.json({ error: 'The list is not ready to confirm' }, { status: 409 });
      case 'changed':
        return NextResponse.json(
          { error: 'The transcript has changed since you loaded it. Reload the page to see the latest text.' },
          { status: 409 },
        );
      case 'conflict':
        return NextResponse.json(
          { error: 'The transcript changed while confirming. Please try again.' },
          { status: 409 },
        );
    }
  } catch (e) {
    // The real error stays in the server log: it can name the endpoint or the cluster.
    console.error('Confirming list failed', e);
    return NextResponse.json(
      { error: 'Could not store the transcript for search. Please try again.' },
      { status: 502 },
    );
  }
}
