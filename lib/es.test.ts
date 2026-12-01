import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const Client = vi.hoisted(() => vi.fn());
vi.mock('@elastic/elasticsearch', () => ({ Client }));

beforeEach(() => {
  vi.resetModules();
  Client.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('get Elasticsearch client', () => {
  it('fails fast with a clear message when credentials are missing', async () => {
    vi.stubEnv('ES_URL', '');
    vi.stubEnv('ES_API_KEY', '');
    const { getClient } = await import('./es');
    expect(() => getClient()).toThrow('ES_URL and ES_API_KEY must be set');
  });

  it('builds one client from the environment and reuses it', async () => {
    vi.stubEnv('ES_URL', 'https://example.es.io');
    vi.stubEnv('ES_API_KEY', 'key');
    const { getClient } = await import('./es');

    expect(getClient()).toBe(getClient());
    expect(Client).toHaveBeenCalledTimes(1);
    expect(Client).toHaveBeenCalledWith({ node: 'https://example.es.io', auth: { apiKey: 'key' } });
  });
});

describe('index names', () => {
  it('has one index for lists, which also holds the photos, and one for toys', async () => {
    const es = await import('./es');
    expect([es.LISTS_INDEX, es.TOYS_INDEX]).toEqual(['christmas-lists', 'toys']);
    expect(es).not.toHaveProperty('IMAGES_INDEX');
  });
});

describe('EIS inference ID defaults', () => {
  it('uses the preconfigured Jina Reader endpoint and the preconfigured text embedding endpoint by default', async () => {
    vi.stubEnv('ES_OCR_INFERENCE_ID', undefined as never);
    vi.stubEnv('ES_EMBED_INFERENCE_ID', undefined as never);
    const es = await import('./es');
    expect(es.OCR_INFERENCE_ID).toBe('.jina-reader');
    expect(es.EMBED_INFERENCE_ID).toBe('.jina-embeddings-v5-text-small');
  });

  it('has no extraction endpoint setting: nothing used it, so it was removed', async () => {
    const es = await import('./es');
    expect(es).not.toHaveProperty('EXTRACT_INFERENCE_ID');
  });

  it('honours overrides', async () => {
    vi.stubEnv('ES_OCR_INFERENCE_ID', 'my-ocr');
    expect((await import('./es')).OCR_INFERENCE_ID).toBe('my-ocr');
  });
});
