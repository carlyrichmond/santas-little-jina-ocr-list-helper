import { NextResponse, type NextRequest } from 'next/server';
import { checkAccess } from './access';

/** Applies the access rules in lib/access.ts to one request: lets it through, or answers 401 (sign in) or 503. */
export function gate(request: NextRequest): NextResponse {
  const result = checkAccess({ password: process.env.APP_PASSWORD, headers: request.headers });
  if (result.ok) return NextResponse.next();

  return new NextResponse(result.message, {
    status: result.status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(result.status === 401 ? { 'WWW-Authenticate': 'Basic realm="JinaBells", charset="UTF-8"' } : {}),
    },
  });
}
