/** Live concurrency test for the claim logic. Opt-in: `npm run test:integration` (run `npm run setup-es` first). */
import { afterAll, describe, expect, it } from 'vitest';
import { getClient, LISTS_INDEX } from '@/lib/es';
import { claimList, createList } from '@/lib/lists';

const enabled = process.env.ES_INTEGRATION === '1';
const created: string[] = [];

afterAll(async () => {
  if (!enabled) return;
  await Promise.all(created.map((id) => getClient().delete({ index: LISTS_INDEX, id }).catch(() => {})));
});

describe.skipIf(!enabled)('claimList (live cluster)', () => {
  it('lets exactly one of several concurrent requests claim a list', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload', image_data: 'AAAA' });
    created.push(id);

    const claims = await Promise.all(Array.from({ length: 5 }, () => claimList(id)));

    expect(claims.filter((c) => c.kind === 'claimed')).toHaveLength(1);
    expect(claims.filter((c) => c.kind === 'busy')).toHaveLength(4);
  }, 60_000);
});
