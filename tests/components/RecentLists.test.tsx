// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const recentLists = vi.hoisted(() => vi.fn());
vi.mock('@/lib/lists', () => ({ recentLists }));

import RecentLists from '@/components/RecentLists';

afterEach(() => {
  cleanup();
  recentLists.mockReset();
});

describe('RecentLists', () => {
  it('links to each list with its status', async () => {
    recentLists.mockResolvedValue([{ id: 'a', child_name: 'Emma', status: 'done' }]);
    render(await RecentLists());
    expect(screen.getByRole('link', { name: /Emma/ })).toHaveAttribute('href', '/lists/a');
    expect(screen.getByText('done')).toBeInTheDocument();
  });

  it('renders nothing when there are no lists', async () => {
    recentLists.mockResolvedValue([]);
    const { container } = render(await RecentLists());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a hint instead of crashing the page when Elasticsearch is not set up', async () => {
    recentLists.mockRejectedValue(new Error('index_not_found'));
    render(await RecentLists());
    expect(screen.getByText(/once Elasticsearch is set up/)).toBeInTheDocument();
  });
});
