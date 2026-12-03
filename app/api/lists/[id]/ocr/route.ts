import { NextResponse } from 'next/server';
import { upstreamError } from '@/lib/api';
import { claimList, getListImage, releaseList, updateList, type Claim, type ListImage } from '@/lib/lists';
import { streamOcr } from '@/lib/ocr';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Shown to clients and stored on the doc; the real cause only goes to the server log.
const GENERIC_ERROR = 'Could not read the list. Please try again.';
const NO_TEXT_ERROR = 'No text could be read from that image. Try a clearer photo.';
const NO_IMAGE_ERROR = 'List has no image';

class NoTextError extends Error {}

type Claimed = Extract<Claim, { kind: 'claimed' }>;

/**
 * Fetches the photo for a list we have just claimed. The photo is about 1 MB, so it is only read once we
 * know we are the request that will run OCR. If the read throws, the claim is released so
 * the list isn't stuck in `processing` until it goes stale.
 */
async function loadImage(id: string, claim: Claimed): Promise<ListImage | null> {
  try {
    return await getListImage(id);
  } catch (e) {
    await releaseList(id, claim).catch(() => {});
    throw e;
  }
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();
  const headers = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' };

  // Everything before the stream starts can fail on Elasticsearch. A clean 502 lets the browser show "could not read the
  // list" and offer Try again, where an unhandled throw would be a bare 500.
  let claim: Claim;
  let image: ListImage | null = null;
  try {
    claim = await claimList(id);
    if (claim.kind === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (claim.kind === 'done') {
      return new Response(encoder.encode(sse('done', { text: claim.text })), { headers });
    }

    if (claim.kind === 'claimed') {
      image = await loadImage(id, claim);
      if (!image) {
        // If even this write fails, the list stays `processing` until it goes stale, which a retry then recovers from.
        await updateList(id, { status: 'failed', error: NO_IMAGE_ERROR }).catch(() => {});
        return NextResponse.json({ error: NO_IMAGE_ERROR }, { status: 409 });
      }
    }
  } catch (e) {
    return upstreamError(`Starting OCR for list ${id} failed`, e, GENERIC_ERROR);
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
        // We may only have become the claimer after waiting for another request, so the photo may not be loaded yet.
        image ??= await loadImage(id, claim);
        if (!image) {
          await updateList(id, { status: 'failed', error: NO_IMAGE_ERROR }).catch(() => {});
          send('error', { error: NO_IMAGE_ERROR });
          return;
        }
        await runOcr(id, claim, image, abort.signal, send, () => closed);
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
  claim: Claimed,
  image: ListImage,
  signal: AbortSignal,
  send: (event: string, data: unknown) => void,
  isClosed: () => boolean,
) {
  // The type says it is always set, but a hand-edited or older document might not have it: assume JPEG,
  // which is what the browser always re-encodes to.
  const input = { base64: image.image_data, contentType: image.image_content_type ?? 'image/jpeg' };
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
