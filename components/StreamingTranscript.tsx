'use client';

import { useEffect, useState } from 'react';
import Icon from './Icon';
import StatusBadge from './StatusBadge';

interface Props {
  id: string;
  initialText: string;
  initialStatus: 'pending' | 'processing' | 'done' | 'failed';
}

export default function StreamingTranscript({ id, initialText, initialStatus }: Props) {
  // Anything not already done is (re)read on mount, so start in the reading state.
  const [text, setText] = useState(initialStatus === 'done' ? initialText : '');
  const [status, setStatus] = useState<Props['initialStatus']>(initialStatus === 'done' ? 'done' : 'processing');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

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
    } catch {
      setError('Could not save your edits');
    }
  }

  if (editing) {
    return (
      <section aria-labelledby="transcript-title">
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
      <div className="transcript-head">
        <h2 id="transcript-title" className="section-title">
          Transcript
        </h2>
        <StatusBadge status={status} />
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
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
          >
            <Icon name="edit" />
            Edit transcript
          </button>
        )}
        {status === 'failed' && (
          <button type="button" className="btn btn-fill" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    </section>
  );
}
