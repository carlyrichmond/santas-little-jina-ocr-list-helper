import { errors } from '@elastic/elasticsearch';
import { getClient, LISTS_INDEX } from './es';
import { isNotFound } from './es-errors';

export type ListStatus = 'pending' | 'processing' | 'done' | 'failed';

// Utility interface to represent a child's Christmas list document
export interface ListDoc {
  child_name: string;
  source: 'camera' | 'upload';
  ocr_markdown?: string;
  status: ListStatus;
  /** null clears a previous error (an undefined value would be dropped from the partial update). */
  error?: string | null;
  /** When a person confirmed the transcript. Absent or null means not confirmed (and not stored for search). */
  confirmed_at?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * The photo. It is stored as two fields of the list document, so a list and its photo are one document
 * and there is a single source of truth. It is kept out of `ListDoc` and out of what the API returns:
 * see `LIST_FIELDS` and `getListImage`.
 */
export interface ListImage {
  image_data: string;
  image_content_type: string;
}

export type NewList = Pick<ListDoc, 'child_name' | 'source'>;

/**
 * Every field of `ListDoc`. Typing it as `Record<keyof ListDoc, true>` makes the interface the single
 * source of truth: adding a field to `ListDoc` without listing it here, or listing one that isn't on
 * the interface, is a compile error. (An interface is erased at runtime, so the field names have to
 * exist as a value somewhere. This is that value, and the compiler keeps it in step.)
 */
const LIST_DOC_FIELDS: Record<keyof ListDoc, true> = {
  child_name: true,
  source: true,
  ocr_markdown: true,
  status: true,
  error: true,
  confirmed_at: true,
  created_at: true,
  updated_at: true,
};

/**
 * The only fields returned by `getList`, `recentLists` and `claimList`, taken from `ListDoc`. An allowlist
 * rather than an exclusion, so the photo (about 1 MB of base64 in the same document) is never sent to the
 * browser or read when it isn't needed, and a stray field can never leak through the API. The photo is not
 * part of `ListDoc`: it is read on its own, with `getListImage`.
 */
const LIST_FIELDS = Object.keys(LIST_DOC_FIELDS);

/** A `processing` list not touched for this long is assumed orphaned (maxDuration is 120s). */
export const STALE_PROCESSING_MS = 150_000;

/**
 * Stores the list and its photo as one document, so they can never be out of step, and returns the ID
 * Elasticsearch generated for it. No ID is supplied: an `index` request without one always creates a new document,
 * so two lists can never overwrite each other.
 */
export async function createList(input: NewList, image: ListImage): Promise<string> {
  const now = new Date().toISOString();
  const res = await getClient().index({
    index: LISTS_INDEX,
    // No `refresh: 'wait_for'`: that holds the upload open until the next index refresh (about 5 seconds on
    // Serverless). The list page reads by ID, which is real time, so it works immediately. Only the
    // "Recent lists" search on the home page can lag by a few seconds.
    document: { ...input, ...image, status: 'pending', created_at: now, updated_at: now },
  });
  return res._id;
}

/** Get a child's Christmas list by ID (allowlisted fields only). The photo is not part of it: see `getListImage`. */
export async function getList(id: string): Promise<ListDoc | null> {
  try {
    const res = await getClient().get<ListDoc>({ index: LISTS_INDEX, id, _source_includes: LIST_FIELDS });
    return res._source ?? null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** Get the photo for a list by the list's ID, or null if it has none. Reads only the two photo fields. */
export async function getListImage(id: string): Promise<ListImage | null> {
  try {
    const res = await getClient().get<ListImage>({
      index: LISTS_INDEX,
      id,
      _source_includes: ['image_data', 'image_content_type'],
    });
    return res._source?.image_data ? res._source : null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function updateList(id: string, doc: Partial<ListDoc>) {
  await getClient().update({
    index: LISTS_INDEX,
    id,
    doc: { ...doc, updated_at: new Date().toISOString() },
  });
}

/**
 * Saves an edited transcript and, in the same update, un-confirms the list: `confirmed_at` is cleared and the
 * stored embedding (`ocr_semantic`) is removed, so a vector search can never match text that was replaced.
 *
 * A script is used rather than a partial doc. Verified on a throwaway index: a partial doc with
 * `ocr_semantic: null` also stops the semantic query matching, but it leaves `ocr_semantic: null` in the
 * source, whereas `ctx._source.remove` deletes the field and its inference chunks outright.
 * `ocr_semantic` is deliberately not on `ListDoc`, so it cannot go through `updateList`.
 */
export async function saveTranscript(id: string, text: string) {
  await getClient().update({
    index: LISTS_INDEX,
    id,
    script: {
      lang: 'painless',
      source:
        "ctx._source.ocr_markdown = params.text; ctx._source.remove('ocr_semantic'); " +
        'ctx._source.confirmed_at = null; ctx._source.updated_at = params.now;',
      params: { text, now: new Date().toISOString() },
    },
  });
}

export type ConfirmResult =
  | { kind: 'not_found' }
  | { kind: 'not_ready' } // not done yet, or nothing to store
  | { kind: 'changed' } // the stored transcript is not the text the person was looking at (even if confirmed)
  | { kind: 'already_confirmed'; confirmed_at: string } // confirmed, and the stored text equals the text sent
  | { kind: 'conflict' } // edited between the read and the write, so the embedded text would be stale
  | { kind: 'confirmed'; confirmed_at: string };

/**
 * Confirms a transcript: the only place `ocr_semantic` is written, so only confirmed text is embedded.
 * `expectedText` binds the confirmation to what the person saw: a list is only ever reported as confirmed for
 * that exact text. After the read the order is not_found, not_ready, `changed` (text differs, even for a list that
 * is already confirmed, e.g. another tab edited and confirmed it), `already_confirmed` (text equal, so a double
 * click or retry is idempotent), then the write. The write is guarded by the sequence number of the read, so an
 * edit that lands in between gives a 409, which is re-read once (see below) instead of embedding stale text.
 * Other errors (embedding endpoint down, 5xx) throw, and the transcript is untouched because the failed update
 * changes nothing.
 */
export async function confirmList(id: string, expectedText: string): Promise<ConfirmResult> {
  const client = getClient();
  let res;
  try {
    res = await client.get<ListDoc>({ index: LISTS_INDEX, id, _source_includes: LIST_FIELDS });
  } catch (e) {
    if (isNotFound(e)) return { kind: 'not_found' };
    throw e;
  }
  const list = res._source;
  if (!list || res._seq_no === undefined || res._primary_term === undefined) return { kind: 'not_found' };
  if (list.status !== 'done' || !list.ocr_markdown?.trim()) return { kind: 'not_ready' };
  // Strict equality on purpose: the person confirms what they saw, so any difference (another tab's edit) means
  // their text is stale. This comes before the confirmed check so a stale tab is never told its text is confirmed.
  // Nothing is written or embedded.
  if (list.ocr_markdown !== expectedText) return { kind: 'changed' };
  if (list.confirmed_at) return { kind: 'already_confirmed', confirmed_at: list.confirmed_at };

  const now = new Date().toISOString();
  try {
    await client.update({
      index: LISTS_INDEX,
      id,
      if_seq_no: res._seq_no,
      if_primary_term: res._primary_term,
      doc: { ocr_semantic: list.ocr_markdown, confirmed_at: now, updated_at: now },
    });
    return { kind: 'confirmed', confirmed_at: now };
  } catch (e) {
    if (e instanceof errors.ResponseError && e.statusCode === 409) {
      // Two confirms can race: the loser sees 409 but the list is confirmed for this very text, which is success.
      // Re-read once to tell that from an edit. Different text means the person's text is stale.
      const winner = await getList(id);
      if (!winner) return { kind: 'conflict' };
      if (winner.ocr_markdown !== expectedText) return { kind: 'changed' };
      if (winner.confirmed_at) return { kind: 'already_confirmed', confirmed_at: winner.confirmed_at };
      return { kind: 'conflict' };
    }
    throw e;
  }
}

export type Claim =
  | { kind: 'not_found' }
  | { kind: 'done'; text: string }
  | { kind: 'busy' } // another request is running OCR for this list right now
  | { kind: 'claimed'; list: ListDoc; seqNo: number; primaryTerm: number };

/**
 * Atomically moves a list to `processing`.
 * The optimistic-concurrency check means that when two requests race
 * (two tabs, a reload mid-stream, React StrictMode) exactly one wins.
 */
export async function claimList(id: string): Promise<Claim> {
  const client = getClient();
  let res;
  try {
    // Never reads the photo: claiming only needs the status. The OCR route reads the photo after it wins.
    res = await client.get<ListDoc>({ index: LISTS_INDEX, id, _source_includes: LIST_FIELDS });
  } catch (e) {
    if (isNotFound(e)) return { kind: 'not_found' };
    throw e;
  }
  const list = res._source;
  if (!list || res._seq_no === undefined || res._primary_term === undefined) return { kind: 'not_found' };
  if (list.status === 'done') return { kind: 'done', text: list.ocr_markdown ?? '' };

  const fresh = Date.now() - new Date(list.updated_at).getTime() < STALE_PROCESSING_MS;
  if (list.status === 'processing' && fresh) return { kind: 'busy' };

  try {
    const upd = await client.update({
      index: LISTS_INDEX,
      id,
      if_seq_no: res._seq_no,
      if_primary_term: res._primary_term,
      doc: { status: 'processing', error: null, updated_at: new Date().toISOString() },
    });
    if (upd._seq_no === undefined || upd._primary_term === undefined) return { kind: 'busy' };
    return { kind: 'claimed', list, seqNo: upd._seq_no, primaryTerm: upd._primary_term };
  } catch (e) {
    if (e instanceof errors.ResponseError && e.statusCode === 409) return { kind: 'busy' };
    throw e;
  }
}

/** Puts a claimed list (by document ID) back to `pending`,
 * unless something else has touched it since the claim. */
export async function releaseList(id: string, claim: { seqNo: number; primaryTerm: number }) {
  try {
    await getClient().update({
      index: LISTS_INDEX,
      id,
      if_seq_no: claim.seqNo,
      if_primary_term: claim.primaryTerm,
      doc: { status: 'pending', updated_at: new Date().toISOString() },
    });
  } catch (e) {
    if (!(e instanceof errors.ResponseError && e.statusCode === 409)) throw e;
  }
}

/** Returns the most recent lists, with the allowlisted fields only. */
export async function recentLists(n = 10): Promise<(ListDoc & { id: string })[]> {
  const res = await getClient().search<ListDoc>({
    index: LISTS_INDEX,
    size: n,
    sort: [{ created_at: 'desc' }],
    _source_includes: LIST_FIELDS,
  });
  return res.hits.hits.map((hit) => ({ id: hit._id as string, ...(hit._source as ListDoc) }));
}

/** The filters on the All lists page. `review` and `confirmed` are both `done`, split by `confirmed_at`. */
export const LIST_FILTERS = ['all', 'review', 'confirmed', 'failed', 'processing', 'pending'] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];
export type FilterCounts = Record<ListFilter, number>;

export const LISTS_PAGE_SIZE = 20;

/** The Elasticsearch clause for each filter. `all` has none. */
const FILTER_CLAUSES: Record<Exclude<ListFilter, 'all'>, object> = {
  review: { bool: { filter: [{ term: { status: 'done' } }], must_not: [{ exists: { field: 'confirmed_at' } }] } },
  confirmed: { bool: { filter: [{ term: { status: 'done' } }, { exists: { field: 'confirmed_at' } }] } },
  failed: { term: { status: 'failed' } },
  processing: { term: { status: 'processing' } },
  pending: { term: { status: 'pending' } },
};

/** `*` and `?` are wildcards and `\` escapes, so a person's search text must not be able to use them. */
export function escapeWildcard(text: string): string {
  return text.replace(/[\\*?]/g, '\\$&');
}

export interface ListsQuery {
  /** Part of the child's name, any case. Blank means no search. */
  q?: string;
  filter?: ListFilter;
  /** 1-based. */
  page?: number;
}

export interface ListsPage {
  lists: (ListDoc & { id: string })[];
  /** Lists matching the search and the filter: what the pager counts. */
  total: number;
  /** Per filter, for the current search (so the numbers on the buttons match what each would show). */
  counts: FilterCounts;
  /** Per filter across every list, whatever is searched: for the page heading. */
  overall: FilterCounts;
}

function readCounts(buckets: unknown): FilterCounts {
  const b = (buckets ?? {}) as Record<string, { doc_count?: number }>;
  return Object.fromEntries(LIST_FILTERS.map((f) => [f, b[f]?.doc_count ?? 0])) as FilterCounts;
}

/**
 * One page of lists, newest first, with the count for every filter, in a single search.
 *
 * The search term is a `post_filter`-free `query` and the status filter is a `post_filter`, so the counts
 * (aggregations run on the query, before the post filter) always show what each filter would give for the
 * current search. A `global` aggregation gives the totals across every list for the page heading.
 *
 * `child_name` is a `keyword`, so a name search is a case-insensitive `wildcard` on `*text*`. That is a scan
 * of the field, fine for a demo's lists and the reason there is no fuzzy matching (see ADR-004).
 *
 * The sort is `created_at` alone: sorting on `_id` needs fielddata, which is off by default since Elasticsearch 8
 * (`indices.id_field_data.enabled`). Two lists created in the same millisecond could swap places between pages.
 */
export async function searchLists({ q = '', filter = 'all', page = 1 }: ListsQuery = {}): Promise<ListsPage> {
  const term = q.trim();
  const countFilters = Object.fromEntries([['all', { match_all: {} }], ...Object.entries(FILTER_CLAUSES)]);
  const res = await getClient().search<ListDoc>({
    index: LISTS_INDEX,
    from: (Math.max(1, page) - 1) * LISTS_PAGE_SIZE,
    size: LISTS_PAGE_SIZE,
    sort: [{ created_at: 'desc' }],
    track_total_hits: true,
    _source_includes: LIST_FIELDS,
    query: term
      ? { wildcard: { child_name: { value: `*${escapeWildcard(term)}*`, case_insensitive: true } } }
      : { match_all: {} },
    ...(filter === 'all' ? {} : { post_filter: FILTER_CLAUSES[filter] }),
    aggs: {
      counts: { filters: { filters: countFilters } },
      overall: { global: {}, aggs: { counts: { filters: { filters: countFilters } } } },
    },
  });
  const aggs = res.aggregations as
    { counts?: { buckets?: unknown }; overall?: { counts?: { buckets?: unknown } } } | undefined;
  const total = typeof res.hits.total === 'number' ? res.hits.total : (res.hits.total?.value ?? 0);
  return {
    lists: res.hits.hits.map((hit) => ({ id: hit._id as string, ...(hit._source as ListDoc) })),
    total,
    counts: readCounts(aggs?.counts?.buckets),
    overall: readCounts(aggs?.overall?.counts?.buckets),
  };
}
