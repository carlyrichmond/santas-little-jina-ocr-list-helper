'use client';

import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import StatusBadge from './StatusBadge';

interface Props {
  id: string;
  initialText: string;
  initialStatus: 'pending' | 'processing' | 'done' | 'failed';
  /** When the transcript was confirmed, or null/absent if it hasn't been. */
  initialConfirmedAt?: string | null;
}

// Fixed locale and UTC so the server render and the browser agree (no hydration mismatch).
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function StreamingTranscript({ id, initialText, initialStatus, initialConfirmedAt = null }: Props) {
  // Anything not already done is (re)read on mount, so start in the reading state.
  const [text, setText] = useState(initialStatus === 'done' ? initialText : '');
  const [status, setStatus] = useState<Props['initialStatus']>(initialStatus === 'done' ? 'done' : 'processing');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmedAt, setConfirmedAt] = useState<string | null>(initialConfirmedAt);
  const [confirming, setConfirming] = useState(false);
  // Shown after an edit, because the server has un-confirmed the list and the person should know why the badge went.
  const [edited, setEdited] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  // Set after a successful confirm so focus can move once the Confirm button has unmounted.
  const focusEdit = useRef(false);
  // Read out by the live region. Set only by a successful confirm, so a page load or a remount never announces it.
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The Confirm button the person just pressed disappears on success, which would drop focus to <body>.
  // This relies on setConfirmedAt and setConfirming(false) being batched in the same tick as the success, so the
  // Edit button is enabled again by the time focus() is called.
  useEffect(() => {
    if (focusEdit.current) {
      focusEdit.current = false;
      editButton.current?.focus();
    }
  }, [confirmedAt]);

  useEffect(() => {
    if (initialStatus === 'done' && attempt === 0) return;

    const source = new EventSource(`/api/lists/${id}/ocr`);

    const parse = (e: Event): { text?: string; error?: string } | null => {
      try {
        return JSON.parse((e as MessageEvent).data);
      } catch {
        return null;
      }
    };

    source.addEventListener('delta', (e) => setText((t) => t + (parse(e)?.text ?? '')));
    source.addEventListener('done', (e) => {
      setText(parse(e)?.text ?? '');
      setStatus('done');
      source.close();
    });
    // Server-sent `error` events carry JSON; connection errors don't.
    source.addEventListener('error', (e) => {
      setError(parse(e)?.error ?? 'Lost connection while reading the list');
      setStatus('failed');
      source.close();
    });

    return () => source.close();
  }, [id, attempt, initialStatus]);

  function retry() {
    setStatus('processing');
    setConfirmedAt(null);
    setAnnouncement('');
    setEdited(false);
    setError(null);
    setText('');
    setAttempt((a) => a + 1);
  }

  async function save() {
    setError(null);
    try {
      const res = await fetch(`/api/lists/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ocr_markdown: draft }),
      });
      if (!res.ok) throw new Error('save failed');
      setText(draft);
      setEditing(false);
      // The server cleared the confirmation and the stored embedding in the same update.
      setConfirmedAt(null);
      setAnnouncement('');
      setEdited(true);
    } catch {
      setError('Could not save your edits');
    }
  }

  async function confirm() {
    // aria-disabled rather than disabled keeps focus on the button, so clicks are ignored here instead.
    if (confirming) return;
    setError(null);
    setConfirming(true);
    try {
      // Bound to the text on screen, so a stale tab can't confirm text that has since been edited elsewhere.
      const res = await fetch(`/api/lists/${id}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ocr_markdown: text }),
      });
      const body: { confirmed_at?: string; error?: string } | null = await res.json().catch(() => null);
      if (!mounted.current) return;
      if (!res.ok || !body?.confirmed_at) {
        setError(body?.error ?? 'Could not confirm the transcript. Please try again.');
        return;
      }
      setConfirmedAt(body.confirmed_at);
      setAnnouncement('Transcript confirmed');
      setEdited(false);
      focusEdit.current = true;
    } catch {
      if (mounted.current) setError('Could not confirm the transcript. Check your connection and try again.');
    } finally {
      if (mounted.current) setConfirming(false);
    }
  }

  // Rendered in both views so the element persists across the editor and the text it holds is announced reliably.
  const liveRegion = (
    <p className="visually-hidden" role="status">
      {announcement}
    </p>
  );

  if (editing) {
    return (
      <section aria-labelledby="transcript-title">
        {liveRegion}
        <div className="transcript-head">
          <h2 id="transcript-title" className="section-title">
            Edit transcript
          </h2>
        </div>
        <label htmlFor="transcript-draft" className="help">
          Fix anything Jina misread. Your edits replace the saved transcript.
        </label>
        <textarea id="transcript-draft" rows={12} value={draft} onChange={(e) => setDraft(e.target.value)} />
        {error && (
          <div className="callout" role="alert">
            <strong>{error}</strong>
            <p>Check your connection, then save again.</p>
          </div>
        )}
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-empty"
            onClick={() => {
              setError(null);
              setEditing(false);
            }}
          >
            Cancel
          </button>
          <button type="button" className="btn btn-fill" onClick={save}>
            Save transcript
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="transcript-title">
      {liveRegion}
      <div className="transcript-head">
        <h2 id="transcript-title" className="section-title">
          Transcript
        </h2>
        <StatusBadge status={status} />
        {confirmedAt && (
          <span className="badge badge-done">
            Confirmed <time dateTime={confirmedAt}>{formatDate(confirmedAt)}</time>
          </span>
        )}
      </div>
      {status === 'processing' && (
        <div className="progress" aria-hidden="true">
          <span />
        </div>
      )}
      {error && (
        <div className="callout" role="alert">
          <strong>{error}</strong>
          {status === 'failed' && <p>Try again, or start a new list with a sharper photo.</p>}
        </div>
      )}
      {status !== 'failed' && (
        <div className={`transcript${status === 'processing' ? ' cursor' : ''}`} aria-live="polite">
          {text || (status === 'processing' ? 'Reading the list…' : '')}
        </div>
      )}
      <div className="btn-row">
        {status === 'done' && (
          <button
            type="button"
            className="btn btn-base"
            ref={editButton}
            disabled={confirming}
            onClick={() => {
              setError(null);
              setAnnouncement('');
              setDraft(text);
              setEditing(true);
            }}
          >
            <Icon name="edit" />
            Edit transcript
          </button>
        )}
        {status === 'done' && !confirmedAt && (
          <button type="button" className="btn btn-fill" onClick={confirm} aria-disabled={confirming}>
            {confirming ? 'Confirming…' : 'Confirm transcript'}
          </button>
        )}
        {status === 'failed' && (
          <button type="button" className="btn btn-fill" onClick={retry}>
            Try again
          </button>
        )}
      </div>
      {status === 'done' && edited && !confirmedAt && (
        <p className="help">Edited. Confirm again to store it for search.</p>
      )}
      {status === 'done' && !confirmedAt && !edited && (
        <p className="help">
          Confirm when the transcript matches the letter. Confirmed transcripts are stored for search.
        </p>
      )}
    </section>
  );
}
