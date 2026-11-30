/** Checks that `seed-toys` works against a live cluster and is safe to re-run. Opt-in: `npm run test:integration`. */
import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { getClient, TOYS_INDEX } from '@/lib/es';
import { toys } from '@/lib/toys';

const enabled = process.env.ES_INTEGRATION === '1';
const run = () => execFileSync('npx', ['tsx', '--env-file=.env', 'scripts/seed-toys.ts'], { encoding: 'utf8' });

// Only the toys this script seeds are ever removed, so a catalog someone built up by hand is left alone.
afterAll(async () => {
  if (!enabled) return;
  const client = getClient();
  await Promise.all(toys.map(({ id }) => client.delete({ index: TOYS_INDEX, id }).catch(() => {})));
});

describe.skipIf(!enabled)('seed-toys (live cluster)', () => {
  it('indexes the whole sample catalog and embeds it, and a second run overwrites rather than duplicates', async () => {
    const client = getClient();

    expect(run()).toContain(`indexed ${toys.length} of ${toys.length} toys`);
    expect(run()).toContain(`indexed ${toys.length} of ${toys.length} toys`);

    await client.indices.refresh({ index: TOYS_INDEX });
    for (const { id } of toys) {
      expect((await client.exists({ index: TOYS_INDEX, id })) as boolean, id).toBe(true);
    }

    // The semantic field is really populated by the embedding endpoint: a search by meaning finds the right toy.
    const res = await client.search<{ name: string }>({
      index: TOYS_INDEX,
      size: 3,
      _source: ['name'],
      query: { semantic: { field: 'semantic', query: 'a gift for a child who loves dinosaurs' } },
    });
    expect(res.hits.hits.map((h) => h._source?.name)).toContain('Dinosaur Figure Collection');
  }, 120_000);
});
