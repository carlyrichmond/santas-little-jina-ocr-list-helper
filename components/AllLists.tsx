import Link from 'next/link';
import { listsHref, MAX_PAGE } from '@/lib/list-params';
import { LISTS_PAGE_SIZE, type ListFilter, type ListsPage } from '@/lib/lists';
import Icon from './Icon';
import StatusBadge from './StatusBadge';

const FILTER_LABELS: Record<ListFilter, string> = {
  all: 'All',
  review: 'To review',
  confirmed: 'Confirmed',
  failed: 'Failed',
  processing: 'Reading',
  pending: 'Waiting',
};
const FILTER_ORDER = Object.keys(FILTER_LABELS) as ListFilter[];

// UTC, like the confirmed date on the list page, so the server and the browser print the same text.
const when = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

interface Props {
  data: ListsPage;
  q: string;
  filter: ListFilter;
  page: number;
}

/** The search box, the status filters with their counts, the table of lists and the pager. */
export default function AllLists({ data, q, filter, page }: Props) {
  const { lists, total, counts, overall } = data;
  const noLists = overall.all === 0;

  if (noLists) {
    return (
      <div className="table-panel empty">
        <h2>No lists yet</h2>
        <p>Lists appear here once a letter has been photographed or uploaded.</p>
        <Link href="/" className="btn btn-fill">
          New list
        </Link>
      </div>
    );
  }

  const first = total === 0 ? 0 : (page - 1) * LISTS_PAGE_SIZE + 1;
  const last = (page - 1) * LISTS_PAGE_SIZE + lists.length;
  const pages = Math.min(MAX_PAGE, Math.max(1, Math.ceil(total / LISTS_PAGE_SIZE)));

  return (
    <>
      <div className="toolbar">
        <form className="search" action="/lists" role="search">
          <Icon name="search" />
          <label className="sr-only" htmlFor="q">
            Search by child&apos;s name
          </label>
          <input
            className="field"
            id="q"
            name="q"
            type="search"
            placeholder="Search by child's name"
            defaultValue={q}
          />
          {filter !== 'all' && <input type="hidden" name="status" value={filter} />}
        </form>
        <nav className="filters" aria-label="Filter by status">
          {FILTER_ORDER.map((f) => (
            <Link
              key={f}
              href={listsHref({ q, filter: f })}
              aria-current={f === filter ? 'true' : undefined}
              className="filter"
            >
              {FILTER_LABELS[f]} <span className="count">{counts[f]}</span>
            </Link>
          ))}
        </nav>
      </div>

      {lists.length === 0 ? (
        <div className="table-panel empty">
          <h2>{q ? `No lists for “${q}”` : `No ${FILTER_LABELS[filter].toLowerCase()} lists`}</h2>
          <p>
            {q
              ? 'Check the spelling, or clear the search to see every list.'
              : 'Nothing matches this filter right now.'}
          </p>
          <Link href={listsHref({ filter: q ? filter : 'all' })} className="btn btn-base">
            {q ? 'Clear search' : 'Show all lists'}
          </Link>
        </div>
      ) : (
        <div className="table-panel">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Child</th>
                <th scope="col" aria-sort="descending">
                  Uploaded
                </th>
                <th scope="col">From</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {lists.map((l) => (
                <tr key={l.id}>
                  <td className="child">
                    <Link href={`/lists/${l.id}`}>{l.child_name}</Link>
                  </td>
                  <td className="when">
                    {l.created_at && <time dateTime={l.created_at}>{when.format(new Date(l.created_at))}</time>}
                  </td>
                  <td>
                    <span className="source">
                      <Icon name={l.source === 'camera' ? 'camera' : 'upload'} />
                      {l.source === 'camera' ? 'Camera' : 'Upload'}
                    </span>
                  </td>
                  <td className="state">
                    <StatusBadge status={l.status} confirmed={Boolean(l.confirmed_at)} />
                    {l.status === 'failed' && l.error && (
                      <span className="reason">{l.error.length > 160 ? `${l.error.slice(0, 160)}…` : l.error}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="table-foot">
            <span>
              {pages === 1 ? `Showing all ${total}` : `Showing ${first} to ${last} of ${total}`}
              {total === 1 ? ' list' : ' lists'}
            </span>
            {pages > 1 && (
              <nav className="pager" aria-label="Pages">
                {page > 1 ? (
                  <Link href={listsHref({ q, filter, page: page - 1 })} aria-label="Previous page" rel="prev">
                    ‹
                  </Link>
                ) : (
                  <span aria-hidden="true" className="off">
                    ‹
                  </span>
                )}
                <span aria-current="page">
                  Page {page} of {pages}
                </span>
                {page < pages ? (
                  <Link href={listsHref({ q, filter, page: page + 1 })} aria-label="Next page" rel="next">
                    ›
                  </Link>
                ) : (
                  <span aria-hidden="true" className="off">
                    ›
                  </span>
                )}
              </nav>
            )}
          </div>
        </div>
      )}
    </>
  );
}
