import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gate } from './gate';

const local = { host: 'localhost:3000', 'x-forwarded-for': '::1', 'x-forwarded-host': 'localhost:3000' };
const request = (headers: Record<string, string>) => new NextRequest('http://localhost:3000/api/lists', { headers });
const basic = (password: string) => `Basic ${Buffer.from(`u:${password}`).toString('base64')}`;
const passesThrough = (res: Response) => res.headers.get('x-middleware-next') === '1';

afterEach(() => vi.unstubAllEnvs());

describe('gate', () => {
  it('passes a local request when no password is set', () => {
    vi.stubEnv('APP_PASSWORD', '');
    expect(passesThrough(gate(request(local)))).toBe(true);
  });

  it('answers 401 with a Basic challenge when a password is set and none is sent, even for a local request', async () => {
    vi.stubEnv('APP_PASSWORD', 'secret');
    const res = gate(request(local));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Basic realm="JinaBells"/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).not.toContain('secret');
  });

  it('passes a request that sends the password', () => {
    vi.stubEnv('APP_PASSWORD', 'secret');
    expect(passesThrough(gate(request({ ...local, authorization: basic('secret') })))).toBe(true);
  });

  it('rejects a wrong password with 401', () => {
    vi.stubEnv('APP_PASSWORD', 'secret');
    expect(gate(request({ ...local, authorization: basic('wrong') })).status).toBe(401);
  });

  it('answers 503, with no sign-in challenge, for a remote-looking request when no password is configured', async () => {
    vi.stubEnv('APP_PASSWORD', '');
    const res = gate(request({ host: '192.168.50.198:3000', 'x-forwarded-for': '::ffff:192.168.50.198' }));
    expect(res.status).toBe(503);
    expect(res.headers.get('www-authenticate')).toBeNull();
    expect(await res.text()).toMatch(/APP_PASSWORD/);
  });
});
