import type { FakeConfig, RecordedRequest } from '../fake-es';

const BASE = `http://127.0.0.1:${process.env.FAKE_ES_PORT ?? 9299}`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  return (await res.json()) as T;
}

/** Steers the fake Elasticsearch from a test. Call `reset()` before each test so tests never share state. */
export const fakeEs = {
  reset: () => call('/__fake/reset', { method: 'POST' }),
  configure: (patch: Partial<FakeConfig>) => call('/__fake/config', { method: 'POST', body: JSON.stringify(patch) }),
  state: () =>
    call<{
      docs: Record<string, Record<string, unknown>>;
      requests: RecordedRequest[];
      inferenceCalls: number;
      maxInferenceInFlight: number;
      conflicts: number;
    }>('/__fake/state'),
  /** Puts a list straight into the store, for tests that start from an existing list. */
  async seed(doc: Record<string, unknown>, id: string) {
    const res = await fetch(`${BASE}/christmas-lists/_doc/${id}`, { method: 'PUT', body: JSON.stringify(doc) });
    return res.json();
  },
};
