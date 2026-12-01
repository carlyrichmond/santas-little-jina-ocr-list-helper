/**
 * A small fake of the parts of Elasticsearch that JinaBells uses, so the browser tests are deterministic, free and
 * need no cluster. It speaks just enough of the REST API for `@elastic/elasticsearch`: get, index, update (a partial
 * doc or the one script `saveTranscript` sends, with `if_seq_no` / `if_primary_term`), search, and the streamed
 * `document_extraction` inference call. Everything else answers 404.
 *
 * Tests steer it through `/__fake/*` (see `e2e/support/fake-es-client.ts`): reset, set the OCR behaviour, and read back
 * the stored documents and the requests it received.
 *
 * Run it with `npm run e2e:fake-es`. The port comes from `FAKE_ES_PORT` (default 9299).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

interface Doc {
  source: Record<string, unknown>;
  seqNo: number;
}

export interface FakeConfig {
  /** Markdown the OCR endpoint returns. */
  ocrText: string;
  /** How the OCR endpoint behaves: normal, an error response, an error frame in the stream, or an empty transcript. */
  ocrMode: 'ok' | 'http-error' | 'stream-error' | 'empty';
  /** Delay before the OCR stream answers, so a test can observe the "Reading" state. */
  ocrDelayMs: number;
  /** Make `search` answer with an index-not-found error, as before `npm run setup-es` has run. */
  searchMissing: boolean;
  /** Make a get of a list fail with a 500, to check the page's own error handling. */
  getFails: boolean;
}

const DEFAULTS: FakeConfig = {
  ocrText: '# Dear Santa\n\n- A red bicycle\n- A telescope\n- A kitten called Biscuit\n',
  ocrMode: 'ok',
  ocrDelayMs: 0,
  searchMissing: false,
  getFails: false,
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

const PRIMARY_TERM = 1;

function reset() {
  docs = new Map();
  nextSeq = 0;
  config = { ...DEFAULTS };
  requests = [];
  inferenceCalls = 0;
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

/** The only script the app sends (`saveTranscript`): set the text, drop the embedding, clear the confirmation. */
function runSaveTranscript(source: Record<string, unknown>, params: { text: string; now: string }) {
  source.ocr_markdown = params.text;
  delete source.ocr_semantic;
  source.confirmed_at = null;
  source.updated_at = params.now;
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
    if (config.ocrDelayMs) await new Promise((r) => setTimeout(r, config.ocrDelayMs));
    if (config.ocrMode === 'http-error') {
      return send(res, 500, esError('inference_exception', 'the fake OCR endpoint was told to fail', 500));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-elastic-product': 'Elasticsearch' });
    if (config.ocrMode === 'stream-error') {
      res.end(`data: ${JSON.stringify({ error: { reason: 'the fake OCR stream was told to fail' } })}\n\n`);
      return;
    }
    const content = config.ocrMode === 'empty' ? '' : config.ocrText;
    res.write(`data: ${JSON.stringify({ document_extraction: [{ content, format: 'markdown', metadata: {} }] })}\n\n`);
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
    const size = Number(parse(raw).size ?? 10);
    const includes = url.searchParams.get('_source_includes');
    const hits = [...docs]
      .sort((a, b) => String(b[1].source.created_at).localeCompare(String(a[1].source.created_at)))
      .slice(0, size)
      .map(([docId, d]) => ({ _index: index, _id: docId, _source: pick(d.source, includes) }));
    return send(res, 200, { took: 1, timed_out: false, hits: { total: { value: hits.length, relation: 'eq' }, hits } });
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
    const doc = docs.get(id);
    if (!doc) return send(res, 404, esError('document_missing_exception', `[${id}]: document missing`, 404));
    const payload = parse(raw) as {
      doc?: Record<string, unknown>;
      script?: { params: { text: string; now: string } };
    };
    const ifSeq = url.searchParams.get('if_seq_no');
    if (ifSeq !== null && Number(ifSeq) !== doc.seqNo) {
      return send(res, 409, esError('version_conflict_engine_exception', `[${id}]: version conflict`, 409));
    }
    if (payload.script) runSaveTranscript(doc.source, payload.script.params);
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
