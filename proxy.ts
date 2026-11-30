import type { NextRequest } from 'next/server';
import { gate } from '@/lib/gate';

/** Password gate for the app and the children's photos it holds. See lib/access.ts for the rules and their limits. */
export function proxy(request: NextRequest) {
  return gate(request);
}

export const config = {
  // Everything except static assets. Browsers fetch the manifest and icons without credentials, so they must stay open.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icon.svg|icon-maskable.svg|jina-logo.webp).*)',
  ],
};
