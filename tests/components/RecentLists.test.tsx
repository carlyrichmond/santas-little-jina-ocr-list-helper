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
    expect(screen.getByText('To review')).toBeInTheDocument();
  });

  it('shows Confirmed only for a list whose transcript has been confirmed', async () => {
    recentLists.mockResolvedValue([
      { id: 'a', child_name: 'Emma', status: 'done', confirmed_at: '2026-12-01T10:00:00Z' },
      { id: 'b', child_name: 'Leo', status: 'done', confirmed_at: null },
    ]);
    render(await RecentLists());
    expect(screen.getByRole('link', { name: /Emma/ })).toHaveTextContent('Confirmed');
    expect(screen.getByRole('link', { name: /Leo/ })).toHaveTextContent('To review');
  });

  it('shows the date each list was created', async () => {
    recentLists.mockResolvedValue([
      { id: 'a', child_name: 'Emma', status: 'pending', created_at: '2026-11-30T09:14:00Z' },
    ]);
    render(await RecentLists());
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(document.querySelector('time')).toHaveAttribute('dateTime', '2026-11-30T09:14:00Z');
  });

  it('shows an empty state when there are no lists', async () => {
    recentLists.mockResolvedValue([]);
    render(await RecentLists());
    expect(screen.getByText(/No lists yet/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows a hint instead of crashing the page when Elasticsearch is not set up', async () => {
    recentLists.mockRejectedValue(new Error('index_not_found'));
    render(await RecentLists());
    expect(screen.getByText(/once Elasticsearch is set up/)).toBeInTheDocument();
  });

  it('ends with a View all lists link to /lists, with lists, with and without lists', async () => {
    recentLists.mockResolvedValue([{ id: 'a', child_name: 'Emma', status: 'done' }]);
    const { unmount } = render(await RecentLists());
    expect(screen.getByRole('link', { name: 'View all lists' })).toHaveAttribute('href', '/lists');
    unmount();

    recentLists.mockResolvedValue([]);
    render(await RecentLists());
    expect(screen.getByRole('link', { name: 'View all lists' })).toHaveAttribute('href', '/lists');
  });
});
