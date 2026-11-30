import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Who may use the app. There are no accounts: this is a demo that holds photos of children's handwriting and makes
 * paid OCR calls, so the rule is small and honest about what it can and can't promise.
 *
 * - **`APP_PASSWORD` set:** every request needs it, as HTTP Basic auth (any username). This is the real protection,
 *   and it applies to local requests too. Nothing in a request can prove it came from this machine: Next.js sets
 *   `x-forwarded-for` itself on every request, never shows the connecting address, and passes through whatever a
 *   client puts in `Host` and `x-forwarded-*`. A "local requests skip the password" rule could be faked by anyone
 *   who can reach the port, so there isn't one.
 * - **No password:** the app is open for local development, with a guard against exposing it by accident: a request
 *   that looks like it came through a tunnel or from another device is refused with a message to set a password.
 *   This is a guard against mistakes, not a security boundary, because the headers it reads can be faked.
 */

/** Just what the check reads, so it works with `Headers` and in tests. */
export interface HeaderReader {
  get(name: string): string | null;
}

export type AccessResult = { ok: true } | { ok: false; status: 401 | 503; message: string };

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Headers that Next.js never adds itself, so their presence means a tunnel or reverse proxy forwarded the request. */
const PROXY_ONLY_HEADERS = ['forwarded', 'x-real-ip', 'cf-connecting-ip'];

/** The hostname part of a Host header: no port, lower case, and IPv6 literals keep their brackets. */
function hostnameOf(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

const isLocalHost = (host: string | null) => !!host && LOCAL_HOSTNAMES.has(hostnameOf(host));

/** True for the IPv4 and IPv6 loopback addresses, including the IPv4-mapped IPv6 form (::ffff:127.0.0.1). */
function isLoopbackAddress(address: string): boolean {
  const a = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return a === '::1' || /^(::ffff:)?127(\.\d{1,3}){3}$/.test(a);
}

/**
 * Whether a request looks like it came straight from this machine. Only used as a guard when no password is set.
 * Next.js adds `x-forwarded-for: ::1` and `x-forwarded-host: localhost:3000` to an ordinary local request, so those
 * only count as remote if they name something other than this machine.
 */
export function looksLocal(headers: HeaderReader): boolean {
  if (!isLocalHost(headers.get('host'))) return false;
  if (PROXY_ONLY_HEADERS.some((name) => headers.get(name) !== null)) return false;

  const forwardedHost = headers.get('x-forwarded-host');
  if (forwardedHost !== null && !isLocalHost(forwardedHost)) return false;

  const forwardedFor = headers.get('x-forwarded-for');
  if (forwardedFor === null) return true;
  return forwardedFor.split(',').every((address) => isLoopbackAddress(address));
}

/** Compares in constant time, so how long the check takes doesn't leak how much of a guess was right. */
function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** The password from a `Basic` Authorization header, or null if the header is missing or malformed. */
function basicPassword(header: string | null): string | null {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header ?? '');
  if (!match) return null;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  // The first colon ends the username, so a password may itself contain colons.
  return colon === -1 ? null : decoded.slice(colon + 1);
}

export function checkAccess({
  password,
  headers,
}: {
  password: string | undefined;
  headers: HeaderReader;
}): AccessResult {
  if (password) {
    const given = basicPassword(headers.get('authorization'));
    if (given !== null && sameSecret(given, password)) return { ok: true };
    return { ok: false, status: 401, message: 'Sign in with the app password (any username).' };
  }

  if (looksLocal(headers)) return { ok: true };
  return {
    ok: false,
    status: 503,
    message:
      'This app has no password, so it only answers on localhost. To use it from another device or through a tunnel, ' +
      'set APP_PASSWORD in .env and restart it, then sign in with that password (any username).',
  };
}
