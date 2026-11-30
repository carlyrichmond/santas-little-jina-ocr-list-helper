import { createInterface } from 'node:readline/promises';
import { errors } from '@elastic/elasticsearch';
import {
  EMBED_INFERENCE_ID,
  getClient,
  LISTS_INDEX,
  OCR_INFERENCE_ID,
  TOYS_INDEX,
} from '../lib/es';
import { isConfirmed } from '../lib/confirm';
import { isBlocked, isOldVersion, type SetupResult, type Status } from '../lib/setup';

const results: SetupResult[] = [];
const icons: Record<Status, string> = { ok: '✓', created: '✓', skipped: '⚠', failed: '✗' };

function record(name: string, status: Status, note?: string) {
  results.push({ name, status, note });
  console.log(`${icons[status]} ${name}${note ? ` — ${note}` : ''}`);
}

const client = getClient();
const recreate = process.argv.includes('--recreate');

/**
 * document_extraction on EIS is served by Jina Reader (which uses jina-ocr-v1 for images).
 * `model_id` is the only service setting; "jina-ocr-v1" is rejected as unsupported here.
 * If creation fails with 403 "Not authorized to use this model", Jina Reader isn't enabled
 * for your deployment.
 */
const OCR_ENDPOINT_CONFIG = {
  service: 'elastic',
  service_settings: { model_id: 'jina-reader' },
};

// The `embedding` task type serves the multimodal omni models. The text-only models
// (e.g. jina-embeddings-v5-text-small) are `text_embedding` and would be rejected here.
const EMBED_ENDPOINT_CONFIG = {
  service: 'elastic',
  service_settings: { model_id: 'jina-embeddings-v5-omni-nano' },
};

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

async function endpointExists(taskType: string, id: string) {
  try {
    await client.transport.request({ method: 'GET', path: `/_inference/${taskType}/${encodeURIComponent(id)}` });
    return true;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

async function ensureEndpoint(taskType: string, id: string, config: object): Promise<boolean> {
  const name = `inference ${taskType}/${id}`;
  try {
    if (await endpointExists(taskType, id)) {
      record(name, 'ok', 'exists');
      return true;
    }
    if (id.startsWith('.')) {
      record(
        name,
        'failed',
        'preconfigured endpoint not found: enable it on your deployment, or set a custom ID (e.g. santa-ocr) in .env',
      );
      return false;
    }
    await client.transport.request({
      method: 'PUT',
      path: `/_inference/${taskType}/${encodeURIComponent(id)}`,
      body: config,
    });
    record(name, 'created');
    return true;
  } catch (e) {
    record(name, 'failed', message(e));
    return false;
  }
}

async function ensureIndex(index: string, mappings: object): Promise<boolean> {
  const name = `index ${index}`;
  try {
    const exists = await client.indices.exists({ index });
    if (exists && recreate) await client.indices.delete({ index });
    if (exists && !recreate) {
      record(name, 'ok', 'exists (use --recreate to rebuild)');
      return true;
    }
    await client.indices.create({ index, mappings } as never);
    record(name, 'created');
    return true;
  } catch (e) {
    record(name, 'failed', message(e));
    return false;
  }
}

const listsMappings = {
  dynamic: 'strict',
  properties: {
    child_name: { type: 'keyword' },
    source: { type: 'keyword' }, // camera | upload
    // The photo is part of the list document (ADR-001, as amended). Never searched, so not indexed, and the
    // API never returns it with the list: it is read on its own for OCR and for the image route.
    image_data: { type: 'binary' }, // base64 image, as uploaded (JPEG, PNG or WebP)
    image_content_type: { type: 'keyword', index: false },
    ocr_markdown: { type: 'text' },
    status: { type: 'keyword' }, // pending | processing | done | failed
    error: { type: 'text', index: false },
    created_at: { type: 'date' },
    updated_at: { type: 'date' },
    items: {
      type: 'nested', // filled by the extended flow
      properties: {
        name: { type: 'text', fields: { keyword: { type: 'keyword' } } },
        category: { type: 'keyword' },
        quantity: { type: 'integer' },
        raw: { type: 'text' },
        matches: {
          properties: {
            toy_id: { type: 'keyword' },
            name: { type: 'text' },
            score: { type: 'float' },
          },
        },
      },
    },
  },
};

const toysMappings = {
  properties: {
    name: { type: 'text', copy_to: 'semantic' },
    description: { type: 'text', copy_to: 'semantic' },
    category: { type: 'keyword', copy_to: 'semantic' },
    age_min: { type: 'integer' },
    age_max: { type: 'integer' },
    price: { type: 'float' },
    image_url: { type: 'keyword', index: false },
    semantic: { type: 'semantic_text', inference_id: EMBED_INFERENCE_ID },
  },
};

/**
 * Confirms from user whether to recreate existing indices.
 * @returns A promise resolving to a boolean indicating whether to proceed.
 */
async function confirmRecreate(): Promise<boolean> {
  if (!recreate || process.argv.includes('--yes')) return true;
  if (!process.stdin.isTTY) {
    console.log('--recreate deletes existing indices and all stored lists. Re-run with --yes to confirm.');
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`--recreate will delete ${LISTS_INDEX} and ${TOYS_INDEX} (all lists and images). Would you like to proceed? (Y/N): `);
  rl.close();
  return isConfirmed(answer);
}

async function main() {
  if (!(await confirmRecreate())) {
    record('recreate', 'skipped', 'not confirmed');
    return;
  }
  try {
    const info = await client.info();
    const version = info.version.number;
    const old = isOldVersion(version, info.version.build_flavor);
    record(`connected to ${info.name}`, old ? 'skipped' : 'ok', `Elasticsearch ${version}${old ? ' (9.6+ recommended for document_extraction)' : ''}`);
  } catch (e) {
    record('connection', 'failed', message(e));
    return;
  }

  await ensureEndpoint('document_extraction', OCR_INFERENCE_ID, OCR_ENDPOINT_CONFIG);
  const embedReady = await ensureEndpoint('embedding', EMBED_INFERENCE_ID, EMBED_ENDPOINT_CONFIG);
  await ensureIndex(LISTS_INDEX, listsMappings);

  if (embedReady) {
    await ensureIndex(TOYS_INDEX, toysMappings);
  } else {
    record(`index ${TOYS_INDEX}`, 'skipped', 'needs the embedding endpoint (only used by the extended flow)');
  }
}

await main();

console.log('\nSummary');
console.table(results.map(({ name, status, note }) => ({ name, status, note: note ?? '' })));

const required = [`inference document_extraction/${OCR_INFERENCE_ID}`, `index ${LISTS_INDEX}`];
process.exit(isBlocked(results, required) ? 1 : 0);
