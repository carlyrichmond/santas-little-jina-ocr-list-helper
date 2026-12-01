// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import AllLists from '@/components/AllLists';
import type { FilterCounts, ListsPage } from '@/lib/lists';

afterEach(cleanup);

const counts = (over: Partial<FilterCounts> = {}): FilterCounts => ({
  all: 0,
  review: 0,
  confirmed: 0,
  failed: 0,
  processing: 0,
  pending: 0,
  ...over,
});

function data(over: Partial<ListsPage> = {}): ListsPage {
  const c = counts({ all: 4, review: 1, confirmed: 1, failed: 1, pending: 1 });
  return {
    lists: [
      {
        id: 'a',
        child_name: 'Ada',
        source: 'camera',
        status: 'done',
        created_at: '2026-11-30T09:14:00Z',
        updated_at: '',
      },
      {
        id: 'b',
        child_name: 'Ben',
        source: 'upload',
        status: 'failed',
        error: 'The photo was too blurry to read.',
        created_at: '2026-11-29T18:05:00Z',
        updated_at: '',
      },
      {
        id: 'c',
        child_name: 'Cal',
        source: 'upload',
        status: 'done',
        confirmed_at: '2026-11-30T10:00:00Z',
        created_at: '2026-11-28T10:00:00Z',
        updated_at: '',
      },
      { id: 'd', child_name: 'Dee', source: 'upload', status: 'pending', created_at: '', updated_at: '' },
    ],
    total: 4,
    counts: c,
    overall: c,
    ...over,
  };
}

const row = (name: string) => screen.getByRole('link', { name }).closest('tr') as HTMLElement;

describe('AllLists table', () => {
  it('puts an icon beside the source of every list, so From is never bare text', () => {
    const { container } = render(<AllLists data={data()} q="" filter="all" page={1} />);
    const sources = container.querySelectorAll('td .source');
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source.querySelector('svg')).not.toBeNull();
  });

  it('renders the search as a search field with the shared field class, which the stylesheet styles', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    const box = screen.getByRole('searchbox', { name: "Search by child's name" });
    expect(box).toHaveClass('field');
    expect(box).toHaveAttribute('type', 'search');
  });

  it('has the four column headers, with Uploaded sorted newest first', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Child', 'Uploaded', 'From', 'Status']);
    expect(screen.getByRole('columnheader', { name: 'Uploaded' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('links each child to their list and shows the UTC date, source and status', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    expect(screen.getByRole('link', { name: 'Ada' })).toHaveAttribute('href', '/lists/a');
    const ada = within(row('Ada'));
    expect(ada.getByText('30 Nov 2026, 09:14')).toHaveAttribute('dateTime', '2026-11-30T09:14:00Z');
    expect(ada.getByText('Camera')).toBeInTheDocument();
    expect(ada.getByText('To review')).toBeInTheDocument();
    expect(within(row('Ben')).getByText('Upload')).toBeInTheDocument();
    expect(within(row('Cal')).getByText('Confirmed')).toBeInTheDocument();
    expect(within(row('Dee')).getByText('Waiting')).toBeInTheDocument();
  });

  it('shows no date when a list has no created_at', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    expect(row('Dee').querySelector('time')).toBeNull();
  });

  it('cuts a very long failure reason at 160 characters with an ellipsis, and leaves 160 whole', () => {
    const long = 'x'.repeat(161);
    const exact = 'y'.repeat(160);
    const mk = (id: string, error: string) => ({
      id,
      child_name: id,
      source: 'upload' as const,
      status: 'failed' as const,
      error,
      created_at: '',
      updated_at: '',
    });
    render(
      <AllLists data={data({ lists: [mk('Long', long), mk('Exact', exact)], total: 2 })} q="" filter="all" page={1} />,
    );
    expect(within(row('Long')).getByText(`${'x'.repeat(160)}…`)).toBeInTheDocument();
    expect(within(row('Exact')).getByText(exact)).toBeInTheDocument();
  });

  it('says why a failed list failed, and only for a failed list', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    expect(within(row('Ben')).getByText('Failed')).toBeInTheDocument();
    expect(within(row('Ben')).getByText('The photo was too blurry to read.')).toBeInTheDocument();
    expect(row('Ada').querySelector('.reason')).toBeNull();
  });

  it('shows a failed list with no stored reason without one', () => {
    const d = data({
      lists: [{ id: 'b', child_name: 'Ben', source: 'upload', status: 'failed', created_at: '', updated_at: '' }],
      total: 1,
    });
    render(<AllLists data={d} q="" filter="all" page={1} />);
    expect(within(screen.getByRole('table')).getByText('Failed')).toBeInTheDocument();
    expect(document.querySelector('.reason')).toBeNull();
  });

  it('renders a child name as text, not markup', () => {
    const d = data({
      lists: [{ id: 'x', child_name: '<b>Eve</b>', source: 'upload', status: 'done', created_at: '', updated_at: '' }],
      total: 1,
    });
    render(<AllLists data={d} q="" filter="all" page={1} />);
    expect(screen.getByRole('link', { name: '<b>Eve</b>' })).toBeInTheDocument();
    expect(document.querySelector('td.child b')).toBeNull();
  });
});

describe('AllLists search and filters', () => {
  it('has a labelled search box holding the current search, as a GET form to /lists', () => {
    render(<AllLists data={data()} q="Em" filter="all" page={1} />);
    const box = screen.getByRole('searchbox', { name: "Search by child's name" });
    expect(box).toHaveValue('Em');
    expect(box).toHaveAttribute('name', 'q');
    expect(screen.getByRole('search')).toHaveAttribute('action', '/lists');
    expect(document.querySelector('input[name="status"]')).toBeNull();
  });

  it('keeps the filter when searching', () => {
    render(<AllLists data={data()} q="" filter="failed" page={1} />);
    expect(document.querySelector('input[type="hidden"][name="status"]')).toHaveValue('failed');
  });

  it('shows all six filters in order with their counts, including those at zero', () => {
    const c = counts({ all: 5, review: 3, failed: 2 });
    render(<AllLists data={data({ counts: c, overall: c })} q="" filter="all" page={1} />);
    const nav = screen.getByRole('navigation', { name: 'Filter by status' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      'All 5',
      'To review 3',
      'Confirmed 0',
      'Failed 2',
      'Reading 0',
      'Waiting 0',
    ]);
    expect(links[1]).toHaveAttribute('href', '/lists?status=review');
    expect(links[0]).toHaveAttribute('href', '/lists');
  });

  it('marks the current filter, and is marked even when its count is 0', () => {
    const c = counts({ all: 5, review: 3 });
    render(<AllLists data={data({ counts: c, overall: c, lists: [], total: 0 })} q="" filter="failed" page={1} />);
    const nav = screen.getByRole('navigation', { name: 'Filter by status' });
    const current = within(nav).getByRole('link', { current: true });
    expect(current).toHaveTextContent('Failed 0');
  });

  it('carries the search into every filter link', () => {
    render(<AllLists data={data()} q="Em ma" filter="all" page={1} />);
    const nav = screen.getByRole('navigation', { name: 'Filter by status' });
    expect(within(nav).getByRole('link', { name: /Failed/ })).toHaveAttribute('href', '/lists?q=Em+ma&status=failed');
    expect(within(nav).getByRole('link', { name: /^All/ })).toHaveAttribute('href', '/lists?q=Em+ma');
  });

  it('uses the labels people see: Reading and Waiting', () => {
    const c = counts({ all: 2, processing: 1, pending: 1 });
    render(<AllLists data={data({ counts: c, overall: c })} q="" filter="all" page={1} />);
    expect(screen.getByRole('link', { name: /Reading/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Waiting/ })).toBeInTheDocument();
  });
});

describe('AllLists empty states', () => {
  it('points to New list when there are no lists at all, with no table or filters', () => {
    const c = counts();
    render(<AllLists data={{ lists: [], total: 0, counts: c, overall: c }} q="" filter="all" page={1} />);
    expect(screen.getByRole('heading', { name: 'No lists yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New list' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('names the search when nothing matches, and offers Clear search that keeps the filter', () => {
    const d = data({ lists: [], total: 0, counts: counts({ all: 0 }) });
    render(<AllLists data={d} q="Zed" filter="failed" page={1} />);
    expect(screen.getByRole('heading', { name: 'No lists for “Zed”' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear search' })).toHaveAttribute('href', '/lists?status=failed');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says no matching filter lists when a filter is empty, and offers Show all lists', () => {
    render(<AllLists data={data({ lists: [], total: 0 })} q="" filter="failed" page={1} />);
    expect(screen.getByRole('heading', { name: 'No failed lists' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show all lists' })).toHaveAttribute('href', '/lists');
  });

  it('shows the search text as text, not markup', () => {
    render(<AllLists data={data({ lists: [], total: 0 })} q="<i>x</i>" filter="all" page={1} />);
    expect(screen.getByRole('heading', { name: 'No lists for “<i>x</i>”' })).toBeInTheDocument();
    expect(document.querySelector('h2 i')).toBeNull();
  });
});

describe('AllLists pager', () => {
  const many = (total: number, n = 20) =>
    data({
      total,
      lists: Array.from({ length: n }, (_, i) => ({
        id: `id${i}`,
        child_name: `Child ${i}`,
        source: 'upload' as const,
        status: 'done' as const,
        created_at: '',
        updated_at: '',
      })),
    });

  it('has no pager and says "Showing all" for one page', () => {
    render(<AllLists data={data()} q="" filter="all" page={1} />);
    expect(screen.getByText('Showing all 4 lists')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument();
  });

  it('uses the singular for one list', () => {
    render(<AllLists data={many(1, 1)} q="" filter="all" page={1} />);
    expect(screen.getByText('Showing all 1 list')).toBeInTheDocument();
  });

  it('on the first page, has Next but no Previous link', () => {
    render(<AllLists data={many(45)} q="" filter="all" page={1} />);
    expect(screen.getByText('Showing 1 to 20 of 45 lists')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Previous page' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Next page' })).toHaveAttribute('href', '/lists?page=2');
  });

  it('in the middle, links both ways and keeps the search and filter', () => {
    render(<AllLists data={many(45)} q="Em" filter="review" page={2} />);
    expect(screen.getByText('Showing 21 to 40 of 45 lists')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Previous page' })).toHaveAttribute('href', '/lists?q=Em&status=review');
    expect(screen.getByRole('link', { name: 'Next page' })).toHaveAttribute('href', '/lists?q=Em&status=review&page=3');
  });

  it('on the last page, shows the short range and has no Next link', () => {
    render(<AllLists data={many(45, 5)} q="" filter="all" page={3} />);
    expect(screen.getByText('Showing 41 to 45 of 45 lists')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next page' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Previous page' })).toHaveAttribute('href', '/lists?page=2');
  });

  it('never shows more pages than the deepest reachable page', () => {
    render(<AllLists data={many(20 * 700)} q="" filter="all" page={500} />);
    expect(screen.getByText('Page 500 of 500')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('has exactly 20 as a full page, with no pager', () => {
    render(<AllLists data={many(20)} q="" filter="all" page={1} />);
    expect(screen.getByText('Showing all 20 lists')).toBeInTheDocument();
    expect(screen.queryByText(/Page 1 of/)).not.toBeInTheDocument();
  });
});
