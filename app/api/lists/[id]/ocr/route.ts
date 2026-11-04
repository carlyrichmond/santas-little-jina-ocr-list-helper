import { NextResponse } from 'next/server';
import { getListWithImage, updateList } from '@/lib/lists';
import { streamOcr, type OcrInput } from '@/lib/ocr';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const list = await getListWithImage(id);
  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const encoder = new TextEncoder();
  const headers = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' };

  if (list.status === 'done') {
    const body = sse('done', { text: list.ocr_markdown ?? '' });
    return new Response(encoder.encode(body), { headers });
  }

  if (!list.image_data) return NextResponse.json({ error: 'List has no image' }, { status: 409 });
  const input: OcrInput = { base64: list.image_data, contentType: list.image_content_type ?? 'image/jpeg' };

  await updateList(id, { status: 'processing', error: undefined });

  const stream = new ReadableStream({
    async start(controller) {
      let text = '';
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(sse(event, data)));
      };
      request.signal.addEventListener('abort', () => {
        closed = true;
      });

      try {
        for await (const delta of streamOcr(input)) {
          text += delta;
          send('delta', { text: delta });
          // Client went away: stop reading, leave the list pending so OCR can be retried.
          if (closed) {
            await updateList(id, { status: 'pending' });
            return;
          }
        }
        await updateList(id, { status: 'done', ocr_markdown: text });
        send('done', { text });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        await updateList(id, { status: 'failed', error }).catch(() => {});
        send('error', { error });
      } finally {
        if (!closed) controller.close();
      }
    },
  });

  return new Response(stream, { headers });
}
