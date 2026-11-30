import { randomUUID } from 'node:crypto';
import { errors } from '@elastic/elasticsearch';
import { getClient, LISTS_INDEX } from './es';

export type ListStatus = 'pending' | 'processing' | 'done' | 'failed';

// Utility interface to represent a child's Christmas list document
export interface ListDoc {
  child_name: string;
  source: 'camera' | 'upload';
  ocr_markdown?: string;
  status: ListStatus;
  /** null clears a previous error (an undefined value would be dropped from the partial update). */
  error?: string | null;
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

/** Stores the list and its photo as one document, so they can never be out of step. */
export async function createList(input: NewList, image: ListImage): Promise<string> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await getClient().index({
    index: LISTS_INDEX,
    id,
    // No `refresh: 'wait_for'`: that holds the upload open until the next index refresh (about 5 seconds on
    // Serverless). The list page reads by ID, which is real time, so it works immediately. Only the
    // "Recent lists" search on the home page can lag by a few seconds.
    document: { ...input, ...image, status: 'pending', created_at: now, updated_at: now },
  });
  return id;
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

function isNotFound(e: unknown) {
  return typeof e === 'object' && e !== null && (e as { statusCode?: number }).statusCode === 404;
}
