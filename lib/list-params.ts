import { LIST_FILTERS, type ListFilter } from './lists';

export const MAX_SEARCH_LENGTH = 100;
/** Elasticsearch refuses `from + size` above 10,000, so a page number is capped well inside that. */
export const MAX_PAGE = 500;

type Param = string | string[] | undefined;
const first = (v: Param) => (Array.isArray(v) ? v[0] : v);

/** The All lists page's URL parameters, made safe: anything unrecognised falls back to the default. */
export function parseListParams(params: Record<string, Param>): { q: string; filter: ListFilter; page: number } {
  const q = (first(params.q) ?? '').trim().slice(0, MAX_SEARCH_LENGTH);
  const f = first(params.status);
  const filter = (LIST_FILTERS as readonly string[]).includes(f ?? '') ? (f as ListFilter) : 'all';
  const n = Number.parseInt(first(params.page) ?? '', 10);
  const page = Number.isFinite(n) ? Math.min(Math.max(n, 1), MAX_PAGE) : 1;
  return { q, filter, page };
}

/** A link back to the page with the given state. Defaults are left out so the plain URL stays `/lists`. */
export function listsHref({ q, filter, page }: { q?: string; filter?: ListFilter; page?: number }): string {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (filter && filter !== 'all') p.set('status', filter);
  if (page && page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `/lists?${s}` : '/lists';
}
