// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StreamingTranscript from '@/components/StreamingTranscript';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, (e: Event) => void>();
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: Event) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data?: unknown) {
    act(() =>
      this.listeners.get(type)?.(
        new MessageEvent(type, { data: data === undefined ? undefined : JSON.stringify(data) }),
      ),
    );
  }
}
const source = () => FakeEventSource.instances.at(-1)!;

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StreamingTranscript', () => {
  it('shows a stored transcript without opening a stream', () => {
    render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
    expect(screen.getByText('- a bike')).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('opens a stream for an unfinished list and appends deltas as they arrive', () => {
    render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
    expect(screen.getByText('Reading the list…')).toBeInTheDocument();
    expect(source().url).toBe('/api/lists/abc/ocr');

    source().emit('delta', { text: 'Dear ' });
    source().emit('delta', { text: 'Santa' });
    expect(screen.getByText('Dear Santa')).toBeInTheDocument();

    source().emit('done', { text: 'Dear Santa,' });
    expect(screen.getByText('Dear Santa,')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit transcript/ })).toBeInTheDocument();
    expect(source().closed).toBe(true);
  });

  it('shows the server error and retries with a fresh stream', async () => {
    render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
    source().emit('error', { error: 'Could not read the list. Please try again.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read the list');

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Reading the list…')).toBeInTheDocument();
  });

  it('falls back to a connection message when the error event has no JSON payload', () => {
    render(<StreamingTranscript id="abc" initialText="" initialStatus="processing" />);
    source().emit('error');
    expect(screen.getByRole('alert')).toHaveTextContent('Lost connection');
  });

  it('closes the stream on unmount', () => {
    const { unmount } = render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
    const s = source();
    unmount();
    expect(s.closed).toBe(true);
  });

  describe('editing', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
    });

    it('saves edits via PATCH and shows the new text', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      const box = screen.getByRole('textbox');
      await userEvent.clear(box);
      await userEvent.type(box, '- a red bike');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));

      expect(fetchMock).toHaveBeenCalledWith('/api/lists/abc', expect.objectContaining({ method: 'PATCH' }));
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ocr_markdown: '- a red bike' });
      expect(await screen.findByText('- a red bike')).toBeInTheDocument();
    });

    it('keeps the editor open and shows an error when saving fails', async () => {
      fetchMock.mockResolvedValue({ ok: false });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your edits');
      expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('discards the draft on cancel', async () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), ' extra');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('- a bike')).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
