import { randomUUID } from 'node:crypto';
import { getClient, LISTS_INDEX } from './es';

export type ListStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface ListDoc {
  child_name: string;
  source: 'camera' | 'upload';
  image_content_type?: string;
  ocr_markdown?: string;
  status: ListStatus;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface ListWithImage extends ListDoc {
  image_data?: string;
}

export type NewList = Pick<ListDoc, 'child_name' | 'source'> &
  Partial<Pick<ListWithImage, 'image_data' | 'image_content_type'>>;

export async function createList(input: NewList): Promise<string> {
  const id = randomUUID();
  const now = new Date().toISOString();
  await getClient().index({
    index: LISTS_INDEX,
    id,
    refresh: 'wait_for',
    document: { ...input, status: 'pending', created_at: now, updated_at: now },
  });
  return id;
}

export async function getList(id: string): Promise<ListDoc | null> {
  try {
    const res = await getClient().get<ListDoc>({ index: LISTS_INDEX, id, _source_excludes: ['image_data'] });
    return res._source ?? null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** Includes the (large) image payload; only use where the image is actually needed. */
export async function getListWithImage(id: string): Promise<ListWithImage | null> {
  try {
    const res = await getClient().get<ListWithImage>({ index: LISTS_INDEX, id });
    return res._source ?? null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function updateList(id: string, doc: Partial<ListDoc>) {
  await getClient().update({
    index: LISTS_INDEX,
    id,
    refresh: 'wait_for',
    doc: { ...doc, updated_at: new Date().toISOString() },
  });
}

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
