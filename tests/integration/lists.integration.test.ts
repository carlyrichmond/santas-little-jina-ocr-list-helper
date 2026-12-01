/** Live tests for the lists and their photos. Opt-in: `npm run test:integration` (run `npm run setup-es` first). */
import { afterAll, describe, expect, it } from 'vitest';
import { getClient, LISTS_INDEX } from '@/lib/es';
import { claimList, createList, getList, getListImage, recentLists } from '@/lib/lists';

const enabled = process.env.ES_INTEGRATION === '1';
const created: string[] = [];

afterAll(async () => {
  if (!enabled) return;
  await Promise.all(
    created.map((id) =>
      getClient()
        .delete({ index: LISTS_INDEX, id })
        .catch(() => {}),
    ),
  );
});

const photo = { image_data: 'QUJD', image_content_type: 'image/png' };

describe.skipIf(!enabled)('claimList (live cluster)', () => {
  it('lets exactly one of several concurrent requests claim a list', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);

    const claims = await Promise.all(Array.from({ length: 5 }, () => claimList(id)));

    expect(claims.filter((c) => c.kind === 'claimed')).toHaveLength(1);
    expect(claims.filter((c) => c.kind === 'busy')).toHaveLength(4);
  }, 60_000);
});

describe.skipIf(!enabled)('a list and its photo (live cluster)', () => {
  it('are one document: the photo is stored in the list document itself', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);

    const stored = await getClient().get({ index: LISTS_INDEX, id });
    expect(stored._source).toMatchObject({ child_name: 'Integration', status: 'pending', ...photo });
  }, 60_000);

  it('keep the photo out of everything the API returns with a list, but serve it on its own', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);

    expect(await getList(id)).toMatchObject({ child_name: 'Integration', status: 'pending' });
    expect(await getList(id)).not.toHaveProperty('image_data');
    // createList does not wait for a refresh (see lib/lists.ts), so search can lag: refresh so the list is searchable.
    await getClient().indices.refresh({ index: LISTS_INDEX });
    const listed = (await recentLists(100)).find((l) => l.id === id);
    expect(listed, 'the new list is in the recent lists').toBeDefined();
    expect(listed).not.toHaveProperty('image_data');
    expect(await getListImage(id)).toEqual(photo);
  }, 60_000);

  it('return null for the photo of a list that does not exist', async () => {
    expect(await getListImage('integration-no-such-list')).toBeNull();
  }, 60_000);
});
