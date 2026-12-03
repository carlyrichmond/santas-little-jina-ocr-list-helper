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

/** Shown when a save fails for no reason the server explained. The editor adds a connection hint only for this one. */
const SAVE_ERROR = 'Could not save your edits';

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
  const [saving, setSaving] = useState(false);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(initialConfirmedAt);
  const [confirming, setConfirming] = useState(false);
  // The server refused to confirm because the stored transcript is no longer the one on screen (edited or re-read
  // elsewhere). Only a reload can fix that, so it is the only action offered.
  const [stale, setStale] = useState(false);
  // Shown after an edit, because the server has un-confirmed the list and the person should know why the badge went.
  const [edited, setEdited] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  // Set when the button the person pressed goes away (Confirm, or the editor closing), so focus can move to Edit.
  const focusEdit = useRef(false);
  // Read out by the live region. Set only by a successful confirm, so a page load or a remount never announces it.
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Runs after the Confirm button or the editor has unmounted, which would otherwise drop focus to <body>.
  // This relies on the state updates of a success being batched, so Edit is enabled again by the time focus() runs.
  useEffect(() => {
    if (focusEdit.current && editButton.current && !editButton.current.disabled) {
      focusEdit.current = false;
      editButton.current.focus();
    }
  }, [confirmedAt, editing, confirming]);

  // The Confirm and Edit buttons go when the transcript is stale, so focus would drop to <body>: put it on the one
  // thing that is offered, Reload.
  useEffect(() => {
    if (stale) reloadButton.current?.focus();
  }, [stale]);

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
    setStale(false);
    setError(null);
    setText('');
    setAttempt((a) => a + 1);
  }

  /** Saves the draft. Returns the saved text, or null if saving failed (the editor then stays open). */
  async function save(focusEditAfter: boolean): Promise<string | null> {
    if (saving) return null;
    const saved = draft;
    setError(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/lists/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ocr_markdown: saved }),
      });
      if (!res.ok) {
        // A 409 means the list is not in a state that can be edited (it is being read again), and the server says
        // so in words the person can act on. Anything else is shown as the generic failure, with the hint.
        const body: { error?: string } | null = await res.json().catch(() => null);
        if (mounted.current) setError(res.status === 409 && body?.error ? body.error : SAVE_ERROR);
        return null;
      }
      if (!mounted.current) return null;
      // Set before the editor unmounts, so the focus effect sees it on that render.
      focusEdit.current = focusEditAfter;
      setText(saved);
      setEditing(false);
      // The server cleared the confirmation and the stored embedding in the same update.
      setConfirmedAt(null);
      setAnnouncement('');
      setEdited(true);
      return saved;
    } catch {
      if (mounted.current) setError(SAVE_ERROR);
      return null;
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function saveOnly() {
    await save(true);
  }

  async function saveAndConfirm() {
    // Focus moves to Edit once the confirmation succeeds (see confirm), not while it is still in flight.
    const saved = await save(false);
    // Confirm the text just saved: `text` in this closure still holds the old transcript.
    if (saved !== null) await confirm(saved, true);
  }

  /**
   * `restoreFocusOnFailure` is for a confirm that follows Save and confirm: the editor, and the button that was
   * pressed, are already gone, so if the confirm fails focus goes back to Edit instead of being lost to <body>.
   * A plain Confirm that fails keeps focus on its own button, which is still there.
   */
  async function confirm(textToConfirm: string = text, restoreFocusOnFailure = false) {
    // aria-disabled rather than disabled keeps focus on the button, so clicks are ignored here instead.
    if (confirming) return;
    setError(null);
    setConfirming(true);
    try {
      // Bound to the text on screen, so a stale tab can't confirm text that has since been edited elsewhere.
      const res = await fetch(`/api/lists/${id}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ocr_markdown: textToConfirm }),
      });
      const body: { confirmed_at?: string; error?: string; code?: string } | null = await res.json().catch(() => null);
      if (!mounted.current) return;
      // Only `changed` means the text on screen is no longer the stored transcript, which only a reload fixes. The
      // other 409s (`conflict`: it changed during the request, `not_ready`: still being read) are shown as the
      // server's own message with the controls left in place, so the person can simply try again.
      if (res.status === 409 && body?.code === 'changed') {
        setStale(true);
        return;
      }
      if (!res.ok || !body?.confirmed_at) {
        setError(body?.error ?? 'Could not confirm the transcript. Please try again.');
        if (restoreFocusOnFailure) focusEdit.current = true;
        return;
      }
      setConfirmedAt(body.confirmed_at);
      setAnnouncement('Transcript confirmed');
      setEdited(false);
      focusEdit.current = true;
    } catch {
      if (mounted.current) {
        setError('Could not confirm the transcript. Check your connection and try again.');
        if (restoreFocusOnFailure) focusEdit.current = true;
      }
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
        {confirmedAt && (
          <div className="callout callout-warning">
            <strong>This list is confirmed</strong>
            <p>Saving changes removes the confirmation and takes the list out of search until you confirm again.</p>
          </div>
        )}
        <label htmlFor="transcript-draft" className="help">
          Fix anything Jina misread. Your edits replace the saved transcript.
        </label>
        <textarea id="transcript-draft" rows={12} value={draft} onChange={(e) => setDraft(e.target.value)} />
        {error && (
          <div className="callout" role="alert">
            <strong>{error}</strong>
            {error === SAVE_ERROR && <p>Check your connection, then save again.</p>}
          </div>
        )}
        <div className="btn-row editor-actions">
          <button
            type="button"
            className="btn btn-empty"
            disabled={saving}
            onClick={() => {
              setError(null);
              setEditing(false);
              focusEdit.current = true;
            }}
          >
            Cancel
          </button>
          <button type="button" className="btn btn-base push" onClick={saveOnly} aria-disabled={saving}>
            Save transcript
          </button>
          <button type="button" className="btn btn-fill" onClick={saveAndConfirm} aria-disabled={saving}>
            {saving ? 'Saving…' : 'Save and confirm'}
          </button>
        </div>
      </section>
    );
  }

  const reviewing = status === 'done' && !confirmedAt && !stale;

  return (
    <section aria-labelledby="transcript-title">
      {liveRegion}
      <div className="transcript-head">
        <h2 id="transcript-title" className="section-title">
          Transcript
        </h2>
        <StatusBadge status={status} confirmed={Boolean(confirmedAt)} />
      </div>
      {status === 'done' && confirmedAt && (
        <p className="meta-line">
          <Icon name="check" />
          <span>
            Confirmed on <time dateTime={confirmedAt}>{formatDate(confirmedAt)}</time>. This list appears in search.
          </span>
        </p>
      )}
      {status === 'processing' && (
        <div className="progress" aria-hidden="true">
          <span />
        </div>
      )}
      {stale && (
        <div className="callout" role="alert">
          <strong>This transcript changed somewhere else</strong>
          <p>
            It was edited or read again in another tab or on another device, so it wasn&apos;t confirmed. Reload to see
            the latest text, then confirm.
          </p>
          <button type="button" className="btn btn-fill" ref={reloadButton} onClick={() => window.location.reload()}>
            Reload transcript
          </button>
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
        {status === 'done' && !stale && (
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
        {reviewing && (
          <button type="button" className="btn btn-fill" onClick={() => confirm()} aria-disabled={confirming}>
            {confirming ? 'Confirming…' : 'Confirm transcript'}
          </button>
        )}
        {status === 'failed' && (
          <button type="button" className="btn btn-fill" onClick={retry}>
            Try again
          </button>
        )}
      </div>
      {reviewing && (
        <p className="help">
          {edited
            ? 'Edited. Confirm again to add it to search.'
            : 'Confirm when the transcript matches the letter. Only confirmed lists appear in search.'}
        </p>
      )}
    </section>
  );
}
