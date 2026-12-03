// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
  describe('confirming', () => {
    const fetchMock = vi.fn();
    const when = '2026-11-30T10:00:00.000Z';
    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
    });
    const respond = (ok: boolean, body: unknown) => ({ ok, json: () => Promise.resolve(body) });
    const confirmButton = () => screen.queryByRole('button', { name: /Confirm(ing)?/ });

    it('offers to confirm a finished, unconfirmed transcript', () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
    });

    it.each(['pending', 'processing', 'failed'] as const)('does not offer to confirm a %s list', (status) => {
      render(<StreamingTranscript id="abc" initialText="" initialStatus={status} />);
      expect(confirmButton()).not.toBeInTheDocument();
    });

    it('does not offer to confirm a list that is already confirmed, and shows the badge', () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      expect(confirmButton()).not.toBeInTheDocument();
      expect(screen.getByText(/Confirmed on/)).toBeInTheDocument();
      expect(screen.getByText(/Confirmed on/).querySelector('time')).toHaveAttribute('datetime', when);
    });

    it('does not offer to confirm after the transcript has been read from a stream until it is done', () => {
      render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
      expect(confirmButton()).not.toBeInTheDocument();
      source().emit('done', { text: 'Dear Santa' });
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeInTheDocument();
    });

    it('posts to the confirm route and then shows the badge instead of the button', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(fetchMock).toHaveBeenCalledWith('/api/lists/abc/confirm', expect.objectContaining({ method: 'POST' }));
      expect(await screen.findByText(/Confirmed on/)).toBeInTheDocument();
      expect(screen.getByText(/Confirmed on/).querySelector('time')).toHaveAttribute('datetime', when);
      expect(confirmButton()).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('disables the button and says "Confirming…" while the request is in flight, so it cannot be sent twice', async () => {
      let finish!: (v: unknown) => void;
      fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      const busy = screen.getByRole('button', { name: 'Confirming…' });
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(busy);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await act(async () => finish(respond(true, { confirmed_at: when })));
      expect(await screen.findByText(/Confirmed on/)).toBeInTheDocument();
    });

    it('shows the server error in an alert and lets the person try again', async () => {
      fetchMock.mockResolvedValueOnce(
        respond(false, { error: 'Could not store the transcript for search. Please try again.' }),
      );
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not store the transcript for search');
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
      expect(screen.getByText('- a bike')).toBeInTheDocument();

      fetchMock.mockResolvedValueOnce(respond(true, { confirmed_at: when }));
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      expect(await screen.findByText(/Confirmed on/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows a generic alert when the response is not JSON or carries no message', async () => {
      fetchMock.mockResolvedValue({ ok: false, json: () => Promise.reject(new SyntaxError('bad json')) });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the transcript');
      expect(confirmButton()).toHaveTextContent('Confirm transcript');
    });

    it('does not show a badge when a 200 response has no confirmed_at', async () => {
      fetchMock.mockResolvedValue(respond(true, {}));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.queryByText(/Confirmed on/)).not.toBeInTheDocument();
    });

    it('shows a generic alert on a network failure and the button is usable again', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the transcript');
      expect(screen.getByRole('alert')).not.toHaveTextContent('Failed to fetch');
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
    });

    it('returns to unconfirmed after saving an edit, with a note about why', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      expect(confirmButton()).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), ' and a drum');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));

      expect(await screen.findByText('Edited. Confirm again to add it to search.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
      expect(screen.queryByText(/Confirmed on/)).not.toBeInTheDocument();
    });

    it('keeps the confirmation when saving an edit fails, because the server has not changed anything', async () => {
      fetchMock.mockResolvedValue({ ok: false });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your edits');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText(/Confirmed on/)).toBeInTheDocument();
    });

    it('can be confirmed again after an edit', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), '!');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));

      fetchMock.mockResolvedValueOnce(respond(true, { confirmed_at: '2026-12-01T10:00:00.000Z' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByText(/Confirmed on/)).toBeInTheDocument();
      expect(screen.queryByText(/Edited\. Confirm again/)).not.toBeInTheDocument();
    });

    it('confirms exactly the text on screen: the POST body is the displayed transcript', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText={'- a bike\n'} initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ocr_markdown: '- a bike\n' });
    });

    it('sends the text of an edit saved earlier, not the text the page loaded with', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      const box = screen.getByRole('textbox');
      await userEvent.clear(box);
      await userEvent.type(box, '- a red bike');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));

      fetchMock.mockResolvedValueOnce(respond(true, { confirmed_at: when }));
      await userEvent.click(await screen.findByRole('button', { name: 'Confirm transcript' }));

      expect(fetchMock.mock.calls[1][0]).toBe('/api/lists/abc/confirm');
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ ocr_markdown: '- a red bike' });
    });

    it('sends the text streamed from OCR when the list was not done on load', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
      source().emit('done', { text: 'Dear Santa' });
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ocr_markdown: 'Dear Santa' });
    });

    it('while confirming, keeps focus on the busy button, ignores a second click and disables Edit', async () => {
      let finish!: (v: unknown) => void;
      fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      const busy = screen.getByRole('button', { name: 'Confirming…' });
      expect(busy).toHaveFocus();
      expect(screen.getByRole('button', { name: /Edit transcript/ })).toBeDisabled();

      await userEvent.click(busy);
      await userEvent.keyboard('{Enter}');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await act(async () => finish(respond(true, { confirmed_at: when })));
      expect(screen.getByRole('button', { name: /Edit transcript/ })).toBeEnabled();
    });

    it('announces the confirmation in a status region, which is empty before', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();

      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Transcript confirmed'));
    });

    it('announces nothing on first render of an already confirmed list: the region exists but is empty', () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      expect(screen.getByText(/Confirmed on/)).toBeInTheDocument();
    });

    it('announces only what happened in this session: nothing again after Edit then Cancel', async () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText(/Confirmed on/)).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('has the status region in the editing view as well as the normal view, so it is never remounted', async () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      expect(screen.getByRole('status')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      expect(screen.getByRole('textbox')).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('clears the announcement when the editor is opened, and does not bring it back after cancelling', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Transcript confirmed'));

      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('stays silent after an edit is saved on a confirmed list (the note is shown instead)', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), '!');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));
      await screen.findByText('Edited. Confirm again to add it to search.');
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('announces again after confirming a second time following an edit', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), '!');
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));
      fetchMock.mockResolvedValueOnce(respond(true, { confirmed_at: when }));
      await userEvent.click(await screen.findByRole('button', { name: 'Confirm transcript' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Transcript confirmed'));
    });

    it('moves focus to Edit transcript when the Confirm button goes away, so focus is not lost to the page', async () => {
      fetchMock.mockResolvedValue(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      await screen.findByText(/Confirmed on/);
      expect(screen.getByRole('button', { name: /Edit transcript/ })).toHaveFocus();
    });

    it('leaves focus alone when confirming fails: the button is still there', async () => {
      fetchMock.mockResolvedValue(respond(false, { error: 'nope' }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      await screen.findByRole('alert');
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toHaveFocus();
    });

    it('tells the person to reload when the server says the transcript changed since they loaded it', async () => {
      const message = 'The transcript has changed since you loaded it. Reload the page to see the latest text.';
      fetchMock.mockResolvedValue(respond(false, { error: message }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByText(/Confirmed on/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
    });

    it('clears an earlier error when the editor is opened', async () => {
      fetchMock.mockResolvedValue(respond(false, { error: 'Could not store the transcript for search.' }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('ignores a response that arrives after the component has gone, and logs no error', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let finish!: (v: unknown) => void;
      fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      const { unmount } = render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      unmount();
      await act(async () => finish(respond(true, { confirmed_at: when })));

      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    describe('the confirmed date', () => {
      const originalTz = process.env.TZ;
      afterEach(() => {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
      });

      it.each(['UTC', 'Pacific/Auckland', 'America/Los_Angeles'])(
        'is the UTC day, in en-GB, whatever the time zone of the browser (%s)',
        (tz) => {
          process.env.TZ = tz;
          // 23:30 UTC on 30 November is already 1 December in Auckland and still 30 November in Los Angeles.
          render(
            <StreamingTranscript
              id="abc"
              initialText="- a bike"
              initialStatus="done"
              initialConfirmedAt="2026-11-30T23:30:00.000Z"
            />,
          );
          const time = screen.getByText('30 Nov 2026');
          expect(time.tagName).toBe('TIME');
          expect(time).toHaveAttribute('datetime', '2026-11-30T23:30:00.000Z');
        },
      );

      it('rolls over to the next UTC day just after midnight UTC', () => {
        process.env.TZ = 'America/Los_Angeles';
        render(
          <StreamingTranscript
            id="abc"
            initialText="- a bike"
            initialStatus="done"
            initialConfirmedAt="2026-12-01T00:30:00.000Z"
          />,
        );
        expect(screen.getByText('1 Dec 2026')).toBeInTheDocument();
      });
    });

    it('clears the confirmation when the OCR is retried', async () => {
      render(<StreamingTranscript id="abc" initialText="" initialStatus="pending" />);
      source().emit('error', { error: 'Could not read the list. Please try again.' });
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(confirmButton()).not.toBeInTheDocument();
      expect(screen.queryByText(/Confirmed on/)).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
  });

  describe('review design: one status, warning, save and confirm, stale text', () => {
    const fetchMock = vi.fn();
    const when = '2026-11-30T10:00:00.000Z';
    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
    });
    const respond = (ok: boolean, body: unknown, status = ok ? 200 : 500) => ({
      ok,
      status,
      json: () => Promise.resolve(body),
    });

    it('shows a single "To review" badge for a finished list that is not confirmed', () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      expect(screen.getByText('To review')).toBeInTheDocument();
      expect(screen.queryByText('Confirmed')).not.toBeInTheDocument();
      expect(screen.queryByText('Done')).not.toBeInTheDocument();
      expect(screen.getByText(/Only confirmed lists appear in search/)).toBeInTheDocument();
    });

    it('shows a single "Confirmed" badge and the confirmation line for a confirmed list', () => {
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />);
      expect(screen.getByText('Confirmed')).toBeInTheDocument();
      expect(screen.queryByText('To review')).not.toBeInTheDocument();
      expect(screen.getByText(/Confirmed on/)).toHaveTextContent('This list appears in search.');
    });

    it('warns before editing a confirmed list, and not an unconfirmed one', async () => {
      const { unmount } = render(
        <StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" initialConfirmedAt={when} />,
      );
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      expect(screen.getByText('This list is confirmed')).toBeInTheDocument();
      unmount();

      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      expect(screen.queryByText('This list is confirmed')).not.toBeInTheDocument();
    });

    it('saves then confirms the edited text in one step, and moves focus to Edit', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(respond(true, { confirmed_at: when }));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      const box = screen.getByRole('textbox');
      await userEvent.clear(box);
      await userEvent.type(box, '- a red bike');
      await userEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));

      expect(await screen.findByText(/Confirmed on/)).toBeInTheDocument();
      expect(fetchMock.mock.calls[0][0]).toBe('/api/lists/abc');
      expect(fetchMock.mock.calls[1][0]).toBe('/api/lists/abc/confirm');
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ ocr_markdown: '- a red bike' });
      expect(screen.getByRole('status')).toHaveTextContent('Transcript confirmed');
      expect(screen.getByRole('button', { name: /Edit transcript/ })).toHaveFocus();
    });

    it('does not confirm when saving fails, and keeps the editor open', async () => {
      fetchMock.mockResolvedValue({ ok: false });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your edits');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('leaves the list to review with an error when the save works but confirming does not', async () => {
      fetchMock
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce(
          respond(false, { error: 'Could not store the transcript for search. Please try again.' }, 502),
        );
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.type(screen.getByRole('textbox'), '!');
      await userEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not store the transcript for search');
      expect(screen.getByText('- a bike!')).toBeInTheDocument();
      expect(screen.getByText('To review')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeEnabled();
      // The editor and the button that was pressed are gone: focus must not be lost to <body>.
      await waitFor(() => expect(screen.getByRole('button', { name: /Edit transcript/ })).toHaveFocus());
    });

    it('also returns focus to Edit when the confirm after Save and confirm fails on the network', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error('offline'));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
      await waitFor(() => expect(screen.getByRole('button', { name: /Edit transcript/ })).toHaveFocus());
    });

    it('focuses Edit after a plain save, so focus is not lost when the editor closes', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));
      await waitFor(() => expect(screen.getByRole('button', { name: /Edit transcript/ })).toHaveFocus());
    });

    it('offers only a reload when the server says the transcript changed elsewhere (409)', async () => {
      fetchMock.mockResolvedValue(
        respond(false, { error: 'The transcript has changed since you loaded it.', code: 'changed' }, 409),
      );
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('This transcript changed somewhere else');
      expect(screen.getByRole('button', { name: 'Reload transcript' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Confirm/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Edit transcript/ })).not.toBeInTheDocument();
      // Confirm and Edit are gone, so focus goes to the one thing that is offered instead of being lost to <body>.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Reload transcript' })).toHaveFocus());
    });

    it('shows the server message and keeps Confirm available when the text changed during the request (conflict)', async () => {
      fetchMock.mockResolvedValue(
        respond(false, { error: 'The transcript changed while confirming. Please try again.', code: 'conflict' }, 409),
      );
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      // Trying again is the right move, so this is not the "changed somewhere else, reload" screen.
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The transcript changed while confirming. Please try again.',
      );
      expect(screen.queryByRole('button', { name: 'Reload transcript' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm transcript' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Edit transcript/ })).toBeEnabled();
    });

    it('shows the server message, not the reload screen, when the list is not ready to confirm (not_ready)', async () => {
      fetchMock.mockResolvedValue(
        respond(false, { error: 'The list is not ready to confirm', code: 'not_ready' }, 409),
      );
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('The list is not ready to confirm');
      expect(screen.queryByRole('button', { name: 'Reload transcript' })).not.toBeInTheDocument();
    });

    it('treats a 409 with no code (an unknown cause) as an ordinary failure, not as a stale transcript', async () => {
      fetchMock.mockResolvedValue(respond(false, { error: 'Something else' }, 409));
      render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
      await userEvent.click(screen.getByRole('button', { name: 'Confirm transcript' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Something else');
      expect(screen.queryByRole('button', { name: 'Reload transcript' })).not.toBeInTheDocument();
    });

    describe('save errors', () => {
      const respond = (ok: boolean, body: unknown, status = ok ? 200 : 500) => ({
        ok,
        status,
        json: () => Promise.resolve(body),
      });

      async function openEditorAndSave() {
        render(<StreamingTranscript id="abc" initialText="- a bike" initialStatus="done" />);
        await userEvent.click(screen.getByRole('button', { name: /Edit transcript/ }));
        await userEvent.click(screen.getByRole('button', { name: 'Save transcript' }));
        return await screen.findByRole('alert');
      }

      it('says so, without the connection hint, when the server refuses because the list is being read again (409)', async () => {
        fetchMock.mockResolvedValue(respond(false, { error: 'The list is still being read' }, 409));
        const alert = await openEditorAndSave();
        expect(alert).toHaveTextContent('The list is still being read');
        expect(alert).not.toHaveTextContent('Check your connection');
      });

      it('keeps the generic message and the connection hint for a server error or a dropped connection', async () => {
        fetchMock.mockResolvedValueOnce(respond(false, { error: 'Could not save your edits. Please try again.' }, 502));
        const first = await openEditorAndSave();
        expect(first).toHaveTextContent('Could not save your edits');
        expect(first).toHaveTextContent('Check your connection, then save again.');
      });

      it('keeps the draft in the editor after any failed save', async () => {
        fetchMock.mockResolvedValue(respond(false, { error: 'The list is still being read' }, 409));
        await openEditorAndSave();
        expect(screen.getByRole('textbox')).toHaveValue('- a bike');
      });
    });
  });
});
