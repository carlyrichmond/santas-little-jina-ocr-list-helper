import { randomUUID } from 'node:crypto';
import { errors } from '@elastic/elasticsearch';
import { getClient, LISTS_INDEX } from './es';

export type ListStatus = 'pending' | 'processing' | 'done' | 'failed';

// Utility interface to represent a child's Christmas list document
export interface ListDoc {
  child_name: string;
  source: 'camera' | 'upload';
  image_content_type?: string;
  ocr_markdown?: string;
  status: ListStatus;
  /** null clears a previous error (an undefined value would be dropped from the partial update). */
  error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListWithImage extends ListDoc {
  image_data?: string;
}

export type NewList = Pick<ListDoc, 'child_name' | 'source'> &
  Partial<Pick<ListWithImage, 'image_data' | 'image_content_type'>>;

/** A `processing` list not touched for this long is assumed orphaned (maxDuration is 120s). */
export const STALE_PROCESSING_MS = 150_000;

export async function createList(input: NewList): Promise<string> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await getClient().index({
    index: LISTS_INDEX,
    id,
    refresh: 'wait_for', // so the new list shows up in the recent-lists search straight away
    document: { ...input, status: 'pending', created_at: now, updated_at: now },
  });
  return id;
}

/**
 * Fetches a list document by ID, optionally excluding the image data
 * @param id: document ID
 * @param excludeImage: indicator to exclude the image data from the returned document 
 * @returns 
 */
async function fetchList<T extends ListDoc>(id: string, excludeImage: boolean): Promise<T | null> {
  try {
    const res = await getClient().get<T>({
      index: LISTS_INDEX,
      id,
      ...(excludeImage ? { _source_excludes: ['image_data'] } : {}),
    });
    return res._source ?? null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/**
 * Get a child's Christmas list by ID, excluding the image data
 * @param id: document ID
 * @returns 
 */
export const getList = (id: string) => fetchList<ListDoc>(id, true);

/** Get a child's Christmas list by ID, including the image data 
 * Includes the (large) image payload; only use where the image is actually needed. */
export const getListWithImage = (id: string) => fetchList<ListWithImage>(id, false);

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
  | { kind: 'claimed'; list: ListWithImage; seqNo: number; primaryTerm: number };

/**
 * Atomically moves a list to `processing`. 
 * The optimistic-concurrency check means that when two requests race 
 * (two tabs, a reload mid-stream, React StrictMode) exactly one wins.
 */
export async function claimList(id: string): Promise<Claim> {
  const client = getClient();
  let res;
  try {
    res = await client.get<ListWithImage>({ index: LISTS_INDEX, id });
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

/** Returns the most recent lists, excluding the image data. */
export async function recentLists(n = 10): Promise<(ListDoc & { id: string })[]> {
  const res = await getClient().search<ListDoc>({
    index: LISTS_INDEX,
    size: n,
    sort: [{ created_at: 'desc' }],
    _source_excludes: ['image_data'],
  });
  return res.hits.hits.map((hit) => ({ id: hit._id as string, ...(hit._source as ListDoc) }));
}

function isNotFound(e: unknown) {
  return typeof e === 'object' && e !== null && (e as { statusCode?: number }).statusCode === 404;
}
