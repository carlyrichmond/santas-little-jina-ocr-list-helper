'use client';

import { useEffect, useState } from 'react';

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

  return (
    <section className="stack">
      <h2>Transcript</h2>
      {editing ? (
        <>
          <textarea rows={12} value={draft} onChange={(e) => setDraft(e.target.value)} />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setEditing(false);
              }}
            >
              Cancel
            </button>
            <button type="button" className="primary" onClick={save}>
              Save
            </button>
          </div>
        </>
      ) : (
        <>
          <div className={`card transcript${status === 'processing' ? ' cursor' : ''}`} aria-live="polite">
            {text || (status === 'processing' ? 'Reading the list…' : '')}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            {status === 'done' && (
              <button
                type="button"
                onClick={() => {
                  setDraft(text);
                  setEditing(true);
                }}
              >
                Edit text
              </button>
            )}
            {status === 'failed' && (
              <button type="button" className="primary" onClick={retry}>
                Retry
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
