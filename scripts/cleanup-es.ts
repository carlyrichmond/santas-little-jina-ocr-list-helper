import { createInterface } from 'node:readline/promises';
import { errors } from '@elastic/elasticsearch';
import {
  EMBED_INFERENCE_ID,
  getClient,
  LISTS_INDEX,
  OCR_INFERENCE_ID,
  TOYS_INDEX,
} from '../lib/es';

const client = getClient();
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const keepEndpoints = args.has('--keep-endpoints');
const assumeYes = args.has('--yes');

const indices = [LISTS_INDEX, TOYS_INDEX];
// Delete order matters: the toys index references the embedding endpoint, so indices go first.
// Preconfigured endpoints (leading ".") are managed by Elastic and can't be deleted.
const endpoints = [
  { taskType: 'document_extraction', id: OCR_INFERENCE_ID },
  { taskType: 'text_embedding', id: EMBED_INFERENCE_ID },
].filter((e) => !e.id.startsWith('.'));

const skipped = [
  { taskType: 'document_extraction', id: OCR_INFERENCE_ID },
  { taskType: 'text_embedding', id: EMBED_INFERENCE_ID },
].filter((e) => e.id.startsWith('.'));

function isNotFound(e: unknown) {
  return e instanceof errors.ResponseError && e.statusCode === 404;
}

function message(e: unknown) {
  if (e instanceof errors.ResponseError) {
    const error = (e.meta.body as { error?: { reason?: string; caused_by?: { reason?: string } } })?.error;
    return error?.caused_by?.reason ?? error?.reason ?? e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

async function confirm(): Promise<boolean> {
  if (assumeYes) return true;
  if (!process.stdin.isTTY) {
    console.log('\nNot an interactive terminal: re-run with --yes to delete, or --dry-run to preview.');
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('\nWould you like to proceed? (Y/N): ');
  rl.close();
  return ['y', 'yes'].includes(answer.trim().toLowerCase());
}

let failed = false;

async function run(label: string, action: () => Promise<unknown>) {
  try {
    await action();
    console.log(`✓ deleted ${label}`);
  } catch (e) {
    if (isNotFound(e)) {
      console.log(`✓ ${label} — already gone`);
    } else {
      failed = true;
      console.log(`✗ ${label} — ${message(e)}`);
    }
  }
}

const info = await client.info();
console.log(`Connected to ${info.name} (Elasticsearch ${info.version.number})\n`);

console.log('This will delete:');
console.log(`  • index ${LISTS_INDEX} (all lists, including stored images)`);
console.log(`  • index ${TOYS_INDEX} (the toy catalog)`);
if (!keepEndpoints) {
  for (const e of endpoints) console.log(`  • inference endpoint ${e.taskType}/${e.id}`);
  for (const e of skipped) console.log(`  • (skipping preconfigured endpoint ${e.taskType}/${e.id})`);
}

if (dryRun) {
  console.log('\nDry run: nothing deleted.');
  process.exit(0);
}

if (!(await confirm())) {
  console.log('Aborted, nothing deleted.');
  process.exit(1);
}

console.log();
for (const index of indices) {
  await run(`index ${index}`, () => client.indices.delete({ index }));
}
if (!keepEndpoints) {
  for (const e of endpoints) {
    await run(`inference ${e.taskType}/${e.id}`, () =>
      client.transport.request({
        method: 'DELETE',
        path: `/_inference/${e.taskType}/${encodeURIComponent(e.id)}`,
      }),
    );
  }
}

process.exit(failed ? 1 : 0);
