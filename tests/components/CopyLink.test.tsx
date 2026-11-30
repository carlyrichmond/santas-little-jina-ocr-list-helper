// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CopyLink from '@/components/CopyLink';

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(window, 'prompt').mockImplementation(() => null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setClipboard(undefined);
});

const click = () => act(async () => fireEvent.click(screen.getByRole('button')));

describe('CopyLink', () => {
  it('starts with the call to action', () => {
    render(<CopyLink path="/lists/abc" />);
    expect(screen.getByRole('button', { name: /Copy list link/ })).toBeInTheDocument();
  });

  it('copies the full URL and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    render(<CopyLink path="/lists/abc" />);

    await click();

    expect(writeText).toHaveBeenCalledWith(`${location.origin}/lists/abc`);
    expect(screen.getByRole('button', { name: /copied/ })).toBeInTheDocument();
    expect(window.prompt).not.toHaveBeenCalled();
  });

  it('goes back to the call to action after two seconds', async () => {
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    render(<CopyLink path="/lists/abc" />);
    await click();

    await act(async () => vi.advanceTimersByTime(1_999));
    expect(screen.getByRole('button', { name: /copied/ })).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(2));
    expect(screen.getByRole('button', { name: /Copy list link/ })).toBeInTheDocument();
  });

  it('falls back to a prompt when the clipboard rejects (permission denied)', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    render(<CopyLink path="/lists/abc" />);

    await click();

    expect(window.prompt).toHaveBeenCalledWith('Copy this link', `${location.origin}/lists/abc`);
    expect(screen.queryByRole('button', { name: /copied/ })).not.toBeInTheDocument();
  });

  it('falls back to a prompt when the clipboard API is unavailable (plain HTTP)', async () => {
    setClipboard(undefined);
    render(<CopyLink path="/lists/abc" />);

    await click();

    expect(window.prompt).toHaveBeenCalledWith('Copy this link', `${location.origin}/lists/abc`);
  });
});
