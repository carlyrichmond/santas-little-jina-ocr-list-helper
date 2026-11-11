import { getClient, TOYS_INDEX } from '../lib/es';
import { bulkFailures, toBulkOperations, toys } from '../lib/toys';

/**
 * Seeds the `toys` index with a small sample catalog for the (planned) toy-matching flow.
 * Safe to re-run: each toy has a fixed `_id`, so re-running overwrites rather than duplicates.
 * Prerequisite: run `npm run setup-es` to create the index and EIS endpoint.
 */

const client = getClient();

const info = await client.info();
console.log(`Connected to ${info.name} (Elasticsearch ${info.version.number})`);

if (!(await client.indices.exists({ index: TOYS_INDEX }))) {
  console.error(`✗ index ${TOYS_INDEX} doesn't exist. Run "npm run setup-es" first.`);
  process.exit(1);
}

const res = await client.bulk({ operations: toBulkOperations(TOYS_INDEX), refresh: 'wait_for' });

const failures = bulkFailures(res.items);
for (const { id, reason } of failures) console.error(`✗ ${id} — ${reason}`);

const indexed = toys.length - failures.length;
console.log(`${failures.length ? '⚠' : '✓'} indexed ${indexed} of ${toys.length} toys into ${TOYS_INDEX}`);
process.exit(failures.length ? 1 : 0);
