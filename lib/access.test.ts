import { describe, expect, it } from 'vitest';
import { checkAccess, looksLocal } from './access';

const headers = (values: Record<string, string>) => ({
  get: (name: string) => values[name.toLowerCase()] ?? null,
});
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

// Header sets captured from a real Next.js 16 dev server (not guessed). Next adds the x-forwarded-* headers itself.
const REAL = {
  plainLocal: {
    host: 'localhost:3000',
    'x-forwarded-for': '::1',
    'x-forwarded-host': 'localhost:3000',
    'x-forwarded-port': '3000',
    'x-forwarded-proto': 'http',
  },
  overLan: {
    host: '192.168.50.198:3000',
    'x-forwarded-for': '::ffff:192.168.50.198',
    'x-forwarded-host': '192.168.50.198:3000',
    'x-forwarded-port': '3000',
    'x-forwarded-proto': 'http',
  },
  tunnel: {
    host: '192.168.50.198:3000',
    'x-forwarded-for': '203.0.113.9',
    'x-forwarded-host': 'abc.ngrok.app',
    'x-forwarded-port': '3000',
    'x-forwarded-proto': 'http',
  },
  loopbackWithTunnelHeaders: {
    host: 'localhost:3000',
    'x-forwarded-for': '203.0.113.9',
    'x-forwarded-host': 'abc.ngrok.app',
    'x-forwarded-port': '3000',
    'x-forwarded-proto': 'http',
  },
  // Sent from a LAN address with a faked Host and X-Forwarded-For. The server passed both through untouched.
  spoofedLocal: {
    host: 'localhost:3000',
    'x-forwarded-for': '::1',
    'x-forwarded-host': 'localhost:3000',
    'x-forwarded-port': '3000',
    'x-forwarded-proto': 'http',
  },
};

describe('looksLocal (only a guard against exposing an unprotected app by accident)', () => {
  it('accepts an ordinary local request, including the x-forwarded-* headers Next.js adds itself', () => {
    expect(looksLocal(headers(REAL.plainLocal))).toBe(true);
  });

  it.each(['localhost', 'localhost:3000', 'LOCALHOST:3000', '127.0.0.1:3000', '127.0.0.1', '[::1]:3000', '[::1]'])(
    'accepts Host %s',
    (host) => expect(looksLocal(headers({ host }))).toBe(true),
  );

  it.each([
    'abc123.ngrok.app',
    '192.168.1.20:3000',
    'my-laptop.local:3000',
    'localhost.evil.com',
    '127.0.0.1.evil.com',
    '0.0.0.0:3000',
  ])('refuses Host %s', (host) => expect(looksLocal(headers({ host }))).toBe(false));

  it('refuses a missing Host header', () => {
    expect(looksLocal(headers({}))).toBe(false);
  });

  it('refuses a request over the LAN address, a request through a tunnel, and a rewritten Host that still carries the tunnel headers', () => {
    expect(looksLocal(headers(REAL.overLan))).toBe(false);
    expect(looksLocal(headers(REAL.tunnel))).toBe(false);
    expect(looksLocal(headers(REAL.loopbackWithTunnelHeaders))).toBe(false);
  });

  it.each(['forwarded', 'x-real-ip', 'cf-connecting-ip'])(
    'refuses a local Host when %s shows a proxy forwarded it',
    (name) => {
      expect(looksLocal(headers({ host: 'localhost:3000', [name]: '203.0.113.9' }))).toBe(false);
    },
  );

  it.each([
    ['::1', true],
    ['127.0.0.1', true],
    ['127.5.5.5', true],
    ['::ffff:127.0.0.1', true],
    ['[::1]', true],
    ['::1, 127.0.0.1', true],
    ['192.168.1.5', false],
    ['::ffff:192.168.1.5', false],
    ['10.0.0.1', false],
    ['203.0.113.9', false],
    ['::1, 203.0.113.9', false],
    ['203.0.113.9, ::1', false],
    ['', false],
    ['127.0.0.1.evil.com', false],
  ])('x-forwarded-for %j -> local: %s', (xff, expected) => {
    expect(looksLocal(headers({ host: 'localhost:3000', 'x-forwarded-for': xff }))).toBe(expected);
  });

  it('is fooled by a faked Host and X-Forwarded-For, which is why it is not a security boundary', () => {
    expect(looksLocal(headers(REAL.spoofedLocal))).toBe(true);
  });
});

describe('checkAccess with no password configured', () => {
  it.each([undefined, ''])('lets a local request in for local development (password %j)', (password) => {
    expect(checkAccess({ password, headers: headers(REAL.plainLocal) })).toEqual({ ok: true });
  });

  it('refuses a request that looks remote, so an unprotected app is not exposed by accident, and says what to do', () => {
    for (const real of [REAL.overLan, REAL.tunnel, REAL.loopbackWithTunnelHeaders]) {
      const result = checkAccess({ password: undefined, headers: headers(real) });
      expect(result).toMatchObject({ ok: false, status: 503 });
      expect((result as { message: string }).message).toMatch(/APP_PASSWORD/);
    }
  });
});

describe('checkAccess with a password configured', () => {
  const sign = (real: Record<string, string>, authorization?: string) =>
    headers(authorization ? { ...real, authorization } : real);

  it('needs the password for every request, even one that looks local, because that cannot be proven', () => {
    for (const real of Object.values(REAL)) {
      expect(checkAccess({ password: 'secret', headers: sign(real) }), JSON.stringify(real)).toMatchObject({
        ok: false,
        status: 401,
      });
    }
  });

  it('is not fooled by a faked localhost: the spoofed request is refused without the password', () => {
    expect(checkAccess({ password: 'secret', headers: sign(REAL.spoofedLocal) })).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('accepts the right password with any username, from anywhere', () => {
    for (const real of Object.values(REAL)) {
      for (const user of ['', 'santa', 'anything at all']) {
        const result = checkAccess({ password: 'secret', headers: sign(real, basic(user, 'secret')) });
        expect(result, `${user} / ${JSON.stringify(real)}`).toEqual({ ok: true });
      }
    }
  });

  it('rejects a wrong password, including near misses and the empty string', () => {
    for (const guess of ['wrong', 'secre', 'secrets', 'SECRET', ' secret', 'secret ', '']) {
      expect(
        checkAccess({ password: 'secret', headers: sign(REAL.tunnel, basic('u', guess)) }),
        `guess "${guess}"`,
      ).toMatchObject({
        ok: false,
        status: 401,
      });
    }
  });

  it('handles a password that contains colons and non-ASCII characters', () => {
    for (const password of ['pa:ss:word', 'p@ss wörd ✓']) {
      expect(checkAccess({ password, headers: sign(REAL.tunnel, basic('u', password)) }), password).toEqual({
        ok: true,
      });
    }
  });

  it.each([
    ['a Bearer token', 'Bearer secret'],
    ['no scheme', 'secret'],
    ['not base64', 'Basic !!!not-base64!!!'],
    ['no colon in the decoded value', `Basic ${Buffer.from('secret').toString('base64')}`],
    ['an empty credential', 'Basic '],
  ])('rejects a malformed Authorization header: %s', (_name, authorization) => {
    expect(checkAccess({ password: 'secret', headers: sign(REAL.tunnel, authorization) })).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('is not fooled by the password given as the username', () => {
    expect(checkAccess({ password: 'secret', headers: sign(REAL.tunnel, basic('secret', 'nope')) })).toMatchObject({
      ok: false,
      status: 401,
    });
  });
});
