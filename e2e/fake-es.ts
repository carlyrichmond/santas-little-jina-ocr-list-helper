/**
 * A small fake of the parts of Elasticsearch that JinaBells uses, so the browser tests are deterministic, free and
 * need no cluster. It speaks just enough of the REST API for `@elastic/elasticsearch`: get, index, update (a partial
 * doc or the one script `saveTranscript` sends, with `if_seq_no` / `if_primary_term`), search (match_all, wildcard, term,
 * exists and bool queries, post_filter, from/size, track_total_hits, and filters and global aggregations), and the streamed
 * `document_extraction` inference call. Everything else answers 404.
 *
 * Tests steer it through `/__fake/*` (see `e2e/support/fake-es-client.ts`): reset, set the OCR behaviour, and read back
 * the stored documents and the requests it received.
 *
 * Run it with `npm run e2e:fake-es`. The port comes from `FAKE_ES_PORT` (default 9299).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

interface Doc {
  source: Record<string, unknown>;
  seqNo: number;
}

export interface FakeConfig {
  /** Markdown the OCR endpoint returns. */
  ocrText: string;
  /** How the OCR endpoint behaves: normal, an error response, an error frame in the stream, or an empty transcript. */
  ocrMode: 'ok' | 'http-error' | 'stream-error' | 'empty' | 'chunked' | 'partial-then-error';
  /** Delay before the OCR stream answers, so a test can observe the "Reading" state. */
  ocrDelayMs: number;
  /** Make `search` answer with an index-not-found error, as before `npm run setup-es` has run. */
  searchMissing: boolean;
  /** Make a get of a list fail with a 500, to check the page's own error handling. */
  getFails: boolean;
  /** Make the update that confirms a list (the one that writes `ocr_semantic`) fail, as when the embedding endpoint is down. */
  confirmFails: boolean;
  /** Make the transcript-saving script update fail with a 500. */
  saveFails: boolean;
  /** Hold every update for this long before applying it, so two requests can both read before either writes. */
  updateDelayMs: number;
}

const DEFAULTS: FakeConfig = {
  ocrText: '# Dear Santa\n\n- A red bicycle\n- A telescope\n- A kitten called Biscuit\n',
  ocrMode: 'ok',
  ocrDelayMs: 0,
  searchMissing: false,
  getFails: false,
  confirmFails: false,
  saveFails: false,
  updateDelayMs: 0,
};

export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
}

let docs = new Map<string, Doc>();
let nextSeq = 0;
let config: FakeConfig = { ...DEFAULTS };
let requests: RecordedRequest[] = [];
let inferenceCalls = 0;
let inferenceInFlight = 0;
let maxInferenceInFlight = 0;
let conflicts = 0;

const PRIMARY_TERM = 1;

function reset() {
  docs = new Map();
  nextSeq = 0;
  config = { ...DEFAULTS };
  requests = [];
  inferenceCalls = 0;
  inferenceInFlight = 0;
  maxInferenceInFlight = 0;
  conflicts = 0;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'x-elastic-product': 'Elasticsearch' });
  res.end(JSON.stringify(body));
}

const esError = (type: string, reason: string, status: number) => ({
  error: { root_cause: [{ type, reason }], type, reason },
  status,
});

function pick(source: Record<string, unknown>, includes: string | null): Record<string, unknown> {
  if (!includes) return source;
  const wanted = new Set(includes.split(','));
  return Object.fromEntries(Object.entries(source).filter(([k]) => wanted.has(k)));
}

function parse(raw: string): Record<string, unknown> {
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/**
 * What the transcript-saving script (`saveTranscript`) must do. The fake cannot run Painless, so it checks that the
 * script the app sent still says each of these things, and then does them. If the app stops removing the embedding or
 * clearing the confirmation, the update is refused here and the test that saved a transcript fails.
 */
const REQUIRED_SCRIPT_PARTS = [
  'ctx._source.ocr_markdown = params.text',
  "ctx._source.remove('ocr_semantic')",
  'ctx._source.confirmed_at = null',
  'ctx._source.updated_at = params.now',
];

function runSaveTranscript(
  source: Record<string, unknown>,
  script: { source?: string; params: { text: string; now: string } },
): string | null {
  const missing = REQUIRED_SCRIPT_PARTS.filter((part) => !script.source?.includes(part));
  if (missing.length) return `the update script no longer contains: ${missing.join(' | ')}`;
  source.ocr_markdown = script.params.text;
  delete source.ocr_semantic;
  source.confirmed_at = null;
  source.updated_at = script.params.now;
  return null;
}

type Clause = Record<string, unknown>;

/** A Lucene wildcard pattern (`*`, `?`, `\\` escapes) as a regular expression. */
function wildcardToRegExp(pattern: string, caseInsensitive: boolean): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else if (ch === '*') out += '[\\s\\S]*';
    else if (ch === '?') out += '[\\s\\S]';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, caseInsensitive ? 'is' : 's');
}

/**
 * Evaluates the query clauses the app uses: match_all, wildcard, term, exists and bool (filter, must, must_not).
 * Anything else throws, so an app change to an unsupported clause fails loudly instead of silently matching.
 */
function matches(source: Record<string, unknown>, clause: Clause): boolean {
  const [kind, body] = Object.entries(clause)[0] as [string, Record<string, unknown>];
  if (Object.keys(clause).length !== 1)
    throw new Error(`the fake supports one clause at a time, got ${Object.keys(clause)}`);
  switch (kind) {
    case 'match_all':
      return true;
    case 'term': {
      const [field, v] = Object.entries(body)[0];
      return source[field] === (typeof v === 'object' && v ? (v as Clause).value : v);
    }
    case 'exists':
      return source[body.field as string] != null;
    case 'wildcard': {
      const [field, spec] = Object.entries(body)[0] as [string, { value: string; case_insensitive?: boolean }];
      const value = source[field];
      return typeof value === 'string' && wildcardToRegExp(spec.value, spec.case_insensitive === true).test(value);
    }
    case 'bool': {
      const list = (k: string) => [(body[k] as Clause | Clause[] | undefined) ?? []].flat();
      return (
        list('filter').every((c) => matches(source, c)) &&
        list('must').every((c) => matches(source, c)) &&
        !list('must_not').some((c) => matches(source, c))
      );
    }
    default:
      throw new Error(`the fake does not support the [${kind}] query`);
  }
}

/** Runs a search body: query, post_filter, sort on created_at, from/size, track_total_hits, and filters/global aggs. */
function runSearch(
  body: Record<string, unknown>,
  includes: string | null,
  index: string,
): { error: string } | Record<string, unknown> {
  try {
    const from = Number(body.from ?? 0);
    const size = Number(body.size ?? 10);
    // Elasticsearch refuses to page past index.max_result_window (10,000), and so does the fake.
    if (from + size > 10_000) {
      return {
        error: `Result window is too large, from + size must be less than or equal to: [10000] but was [${from + size}]`,
      };
    }
    const sort = (body.sort ?? [{ created_at: 'desc' }]) as Record<string, unknown>[];
    for (const s of sort) {
      const [field, dir] = Object.entries(s)[0];
      if (field !== 'created_at' || (dir !== 'desc' && dir !== 'asc')) {
        return { error: `the fake only sorts on created_at, got ${JSON.stringify(s)}` };
      }
    }
    const dir = Object.values(sort[0])[0] === 'asc' ? 1 : -1;
    const all = [...docs].sort(
      (a, b) => dir * String(a[1].source.created_at).localeCompare(String(b[1].source.created_at)),
    );
    const query = (body.query as Clause | undefined) ?? { match_all: {} };
    const queried = all.filter(([, d]) => matches(d.source, query));
    // post_filter narrows the hits only: aggregations still see every document the query matched.
    const post = body.post_filter as Clause | undefined;
    const hitsAll = post ? queried.filter(([, d]) => matches(d.source, post)) : queried;

    const aggregate = (defs: Record<string, Record<string, unknown>>, scope: [string, Doc][]) => {
      const out: Record<string, unknown> = {};
      for (const [name, def] of Object.entries(defs)) {
        if (def.filters) {
          const filters = (def.filters as { filters: Record<string, Clause> }).filters;
          out[name] = {
            buckets: Object.fromEntries(
              Object.entries(filters).map(([k, c]) => [
                k,
                { doc_count: scope.filter(([, d]) => matches(d.source, c)).length },
              ]),
            ),
          };
        } else if (def.global) {
          out[name] = {
            doc_count: all.length,
            ...aggregate((def.aggs ?? {}) as Record<string, Record<string, unknown>>, all),
          };
        } else {
          throw new Error(`the fake does not support the aggregation ${JSON.stringify(Object.keys(def))}`);
        }
      }
      return out;
    };
    const aggregations = body.aggs
      ? aggregate(body.aggs as Record<string, Record<string, unknown>>, queried)
      : undefined;

    const exact = body.track_total_hits === true;
    const value = exact ? hitsAll.length : Math.min(hitsAll.length, 10_000);
    const hits = hitsAll
      .slice(from, from + size)
      .map(([docId, d]) => ({ _index: index, _id: docId, _source: pick(d.source, includes) }));
    return {
      took: 1,
      timed_out: false,
      hits: { total: { value, relation: exact || hitsAll.length < 10_000 ? 'eq' : 'gte' }, hits },
      ...(aggregations ? { aggregations } : {}),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://fake');
  const method = req.method ?? 'GET';
  const path = url.pathname;
  const raw = await readBody(req);

  // ---- test controls ----
  if (path === '/__fake/reset' && method === 'POST') {
    reset();
    return send(res, 200, { ok: true });
  }
  if (path === '/__fake/config' && method === 'POST') {
    config = { ...config, ...(parse(raw) as Partial<FakeConfig>) };
    return send(res, 200, config);
  }
  if (path === '/__fake/state' && method === 'GET') {
    return send(res, 200, {
      docs: Object.fromEntries([...docs].map(([id, d]) => [id, { ...d.source, _seq_no: d.seqNo }])),
      requests,
      inferenceCalls,
      /** The most OCR calls that were running at the same time. More than 1 means a list was read twice at once. */
      maxInferenceInFlight,
      /** How many updates were refused with a 409. */
      conflicts,
    });
  }

  // Record what the app sent (the photo is cut so the log stays small, its length is kept for size checks).
  let body: unknown = raw;
  try {
    body = raw ? JSON.parse(raw) : undefined;
  } catch {
    /* keep the raw text */
  }
  requests.push({ method, path, body: summarise(body) });

  if (method === 'HEAD' || path === '/') return send(res, 200, { version: { number: '9.7.0' }, tagline: 'fake' });

  // ---- OCR inference, streamed as SSE ----
  const infer = path.match(/^\/_inference\/document_extraction\/([^/]+)\/_stream$/);
  if (infer && method === 'POST') {
    inferenceCalls += 1;
    inferenceInFlight += 1;
    maxInferenceInFlight = Math.max(maxInferenceInFlight, inferenceInFlight);
    res.on('close', () => (inferenceInFlight -= 1));
    if (config.ocrDelayMs) await new Promise((r) => setTimeout(r, config.ocrDelayMs));
    if (config.ocrMode === 'http-error') {
      return send(res, 500, esError('inference_exception', 'the fake OCR endpoint was told to fail', 500));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-elastic-product': 'Elasticsearch' });
    const frame = (content: string) =>
      `data: ${JSON.stringify({ document_extraction: [{ content, format: 'markdown', metadata: {} }] })}\n\n`;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    if (config.ocrMode === 'stream-error') {
      res.end(`data: ${JSON.stringify({ error: { reason: 'the fake OCR stream was told to fail' } })}\n\n`);
      return;
    }
    if (config.ocrMode === 'chunked' || config.ocrMode === 'partial-then-error') {
      // Several events, and the first one cut in the middle of a line across two writes, as a real stream can be.
      const lines = config.ocrText.split('\n').filter(Boolean);
      const events = lines.map((l, i) => frame(i === 0 ? l : `\n${l}`));
      const first = events[0];
      res.write(first.slice(0, 25));
      await pause(40);
      res.write(first.slice(25));
      const rest = config.ocrMode === 'partial-then-error' ? events.slice(1, 2) : events.slice(1);
      for (const e of rest) {
        await pause(40);
        res.write(e);
      }
      if (config.ocrMode === 'partial-then-error') {
        res.end(`data: ${JSON.stringify({ error: { reason: 'the fake OCR stream broke half way' } })}\n\n`);
        return;
      }
      res.end('data: [DONE]\n\n');
      return;
    }
    res.write(frame(config.ocrMode === 'empty' ? '' : config.ocrText));
    res.end('data: [DONE]\n\n');
    return;
  }

  const m = path.match(/^\/([^/_][^/]*)\/(_doc|_update|_search)(?:\/([^/]+))?$/);
  if (!m) return send(res, 404, esError('not_found', `no such fake route ${method} ${path}`, 404));
  const [, index, op, rawId] = m;
  const id = rawId ? decodeURIComponent(rawId) : undefined;

  if (op === '_search' && (method === 'POST' || method === 'GET')) {
    if (config.searchMissing)
      return send(res, 404, esError('index_not_found_exception', `no such index [${index}]`, 404));
    const result = runSearch(parse(raw), url.searchParams.get('_source_includes'), index as string);
    if (typeof result.error === 'string')
      return send(res, 400, esError('search_phase_execution_exception', result.error, 400));
    return send(res, 200, result);
  }

  if (op === '_doc' && id && method === 'GET') {
    if (config.getFails) return send(res, 500, esError('exception', 'the fake was told to fail', 500));
    const doc = docs.get(id);
    if (!doc) return send(res, 404, { _index: index, _id: id, found: false });
    return send(res, 200, {
      _index: index,
      _id: id,
      _version: 1,
      _seq_no: doc.seqNo,
      _primary_term: PRIMARY_TERM,
      found: true,
      _source: pick(doc.source, url.searchParams.get('_source_includes')),
    });
  }

  // An index request with no id (POST /<index>/_doc) gets a generated one: 20 URL-safe characters, as Elasticsearch's
  // auto-generated ids are, and never an existing id, so it can only create.
  if (op === '_doc' && !id && method === 'POST') {
    const newId = randomBytes(15).toString('base64url');
    const seqNo = nextSeq++;
    docs.set(newId, { source: parse(raw), seqNo });
    return send(res, 201, {
      _index: index,
      _id: newId,
      _version: 1,
      result: 'created',
      _seq_no: seqNo,
      _primary_term: PRIMARY_TERM,
    });
  }

  if (op === '_doc' && id && (method === 'PUT' || method === 'POST')) {
    const seqNo = nextSeq++;
    docs.set(id, { source: parse(raw), seqNo });
    return send(res, 201, {
      _index: index,
      _id: id,
      _version: 1,
      result: 'created',
      _seq_no: seqNo,
      _primary_term: PRIMARY_TERM,
    });
  }

  if (op === '_update' && id && method === 'POST') {
    const payload = parse(raw) as {
      doc?: Record<string, unknown>;
      script?: { source?: string; params: { text: string; now: string } };
    };
    if (config.updateDelayMs) await new Promise((r) => setTimeout(r, config.updateDelayMs));
    if (config.confirmFails && payload.doc && 'ocr_semantic' in payload.doc) {
      return send(res, 502, esError('inference_exception', 'the fake embedding endpoint was told to fail', 502));
    }
    if (config.saveFails && payload.script) {
      return send(res, 500, esError('exception', 'the fake was told to fail the save', 500));
    }
    const doc = docs.get(id);
    if (!doc) return send(res, 404, esError('document_missing_exception', `[${id}]: document missing`, 404));
    const ifSeq = url.searchParams.get('if_seq_no');
    if (ifSeq !== null && Number(ifSeq) !== doc.seqNo) {
      conflicts += 1;
      return send(res, 409, esError('version_conflict_engine_exception', `[${id}]: version conflict`, 409));
    }
    if (payload.script) {
      const problem = runSaveTranscript(doc.source, payload.script);
      if (problem) return send(res, 400, esError('script_exception', problem, 400));
    }
    if (payload.doc) Object.assign(doc.source, payload.doc);
    doc.seqNo = nextSeq++;
    return send(res, 200, {
      _index: index,
      _id: id,
      _version: 2,
      result: 'updated',
      _seq_no: doc.seqNo,
      _primary_term: PRIMARY_TERM,
    });
  }

  return send(res, 404, esError('not_found', `no such fake route ${method} ${path}`, 404));
}

/** Keeps the log readable: the base64 photo is replaced by its length. */
function summarise(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const copy = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  if (typeof copy.image_data === 'string') {
    copy.image_data_length = copy.image_data.length;
    copy.image_data = copy.image_data.slice(0, 16);
  }
  return copy;
}

const port = Number(process.env.FAKE_ES_PORT ?? 9299);
createServer((req, res) => {
  handle(req, res).catch((e) => send(res, 500, esError('fake_exception', String(e), 500)));
}).listen(port, '127.0.0.1', () => console.log(`fake Elasticsearch listening on http://127.0.0.1:${port}`));
