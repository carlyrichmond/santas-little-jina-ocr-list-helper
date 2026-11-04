import { NextResponse } from 'next/server';
import { claimList, releaseList, updateList, type Claim } from '@/lib/lists';
import { streamOcr } from '@/lib/ocr';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Shown to clients and stored on the doc; the real cause only goes to the server log.
const GENERIC_ERROR = 'Could not read the list. Please try again.';
const NO_TEXT_ERROR = 'No text could be read from that image. Try a clearer photo.';

class NoTextError extends Error {}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();
  const headers = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' };

  let claim = await claimList(id);
  if (claim.kind === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (claim.kind === 'done') {
    return new Response(encoder.encode(sse('done', { text: claim.text })), { headers });
  }

  if (claim.kind === 'claimed' && !claim.list.image_data) {
    await updateList(id, { status: 'failed', error: 'List has no image' });
    return NextResponse.json({ error: 'List has no image' }, { status: 409 });
  }

  const deadline = Date.now() + (maxDuration - 10) * 1000;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const abort = new AbortController();
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(sse(event, data)));
      };
      request.signal.addEventListener('abort', () => {
        closed = true;
        abort.abort();
      });

      try {
        // Another request is already reading this list: wait for it to finish (or fail/abort,
        // in which case we take over) rather than starting a second paid OCR run.
        while (claim.kind === 'busy') {
          if (closed || Date.now() > deadline) return;
          await sleep(1000);
          claim = await claimList(id);
        }
        if (claim.kind === 'not_found') {
          send('error', { error: 'Not found' });
          return;
        }
        if (claim.kind === 'done') {
          send('done', { text: claim.text });
          return;
        }
        await runOcr(id, claim, abort.signal, send, () => closed);
      } catch (e) {
        console.error(`OCR stream for list ${id} failed`, e);
        send('error', { error: GENERIC_ERROR });
      } finally {
        if (!closed) controller.close();
      }
    },
  });

  return new Response(stream, { headers });
}

async function runOcr(
  id: string,
  claim: Extract<Claim, { kind: 'claimed' }>,
  signal: AbortSignal,
  send: (event: string, data: unknown) => void,
  isClosed: () => boolean,
) {
  const input = {
    base64: claim.list.image_data as string,
    contentType: claim.list.image_content_type ?? 'image/jpeg',
  };
  let text = '';
  try {
    for await (const delta of streamOcr(input, signal)) {
      text += delta;
      send('delta', { text: delta });
    }
    // An empty transcript is a failure: marking it `done` would hide the list from retries forever.
    if (!text.trim()) throw new NoTextError();
    await updateList(id, { status: 'done', ocr_markdown: text });
    send('done', { text });
  } catch (e) {
    if (isClosed()) {
      // Client went away: leave the list pending so OCR can be retried.
      await releaseList(id, claim).catch(() => {});
      return;
    }
    const error = e instanceof NoTextError ? NO_TEXT_ERROR : GENERIC_ERROR;
    if (!(e instanceof NoTextError)) console.error(`OCR for list ${id} failed`, e);
    await updateList(id, { status: 'failed', error }).catch(() => {});
    send('error', { error });
  }
}
