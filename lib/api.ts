import { NextResponse } from 'next/server';

/**
 * A clean JSON 502 for a failure talking to Elasticsearch. The real error goes to the server log only, because it can
 * name the endpoint or the cluster. `message` is what the person sees, so it says what to do next.
 */
export function upstreamError(context: string, e: unknown, message: string) {
  console.error(context, e);
  return NextResponse.json({ error: message }, { status: 502 });
}
