'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { prepareImage, type PreparedImage } from '@/lib/image';
import CameraCapture from './CameraCapture';
import Icon from './Icon';

type Mode = 'camera' | 'upload';

export default function NewListForm() {
  const router = useRouter();
  const [childName, setChildName] = useState('');
  const [mode, setMode] = useState<Mode | null>(null);
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPicked(blob: Blob) {
    setError(null);
    try {
      setImage(await prepareImage(blob));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong reading that image');
    }
  }

  function reset() {
    setImage(null);
    setMode(null);
    setError(null);
  }

  const ready = childName.trim() !== '' && image !== null;

  async function submit() {
    if (!image) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          childName,
          image: { base64: image.base64, contentType: image.contentType },
          source: mode ?? 'upload',
        }),
      });
      // A proxy or crash can return a non-JSON error page.
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'Could not save the list');
      router.push(body.listUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the list');
      setBusy(false);
    }
  }

  return (
    <section className="panel new-list-form" aria-labelledby="new-list">
      <h2 id="new-list" className="panel-title">
        New list
      </h2>

      <div className="form-row">
        <label htmlFor="childName">Child&apos;s first name</label>
        <input
          id="childName"
          type="text"
          maxLength={40}
          value={childName}
          onChange={(e) => setChildName(e.target.value)}
          placeholder="Emma"
          autoComplete="off"
        />
      </div>

      {!image && mode === null && (
        <div className="capture" role="group" aria-label="Add the letter">
          <button type="button" className="capture-option" onClick={() => setMode('camera')}>
            <Icon name="camera" />
            <div>
              <strong>Take photo</strong>
              <span>Use this device&apos;s camera</span>
            </div>
          </button>
          <button type="button" className="capture-option" onClick={() => setMode('upload')}>
            <Icon name="upload" />
            <div>
              <strong>Upload scan</strong>
              <span>A photo or scan of the letter</span>
            </div>
          </button>
        </div>
      )}

      {!image && mode === 'camera' && (
        <div className="form-row">
          <CameraCapture onCapture={onPicked} />
        </div>
      )}

      {!image && mode === 'upload' && (
        <div className="form-row">
          <label htmlFor="scan">Scan of the letter</label>
          <input
            id="scan"
            type="file"
            accept="image/*"
            onChange={(e) => e.target.files?.[0] && onPicked(e.target.files[0])}
          />
        </div>
      )}

      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="preview" src={image.previewUrl} alt="Preview of the captured list" />
      )}

      {error && (
        <div className="callout" role="alert">
          <strong>{error}</strong>
        </div>
      )}

      <div className="btn-row">
        {mode !== null && (
          <button type="button" className="btn btn-empty" onClick={reset} disabled={busy}>
            {image ? 'Retake' : 'Back'}
          </button>
        )}
        <button type="button" className="btn btn-fill" onClick={submit} disabled={!ready || busy}>
          {busy ? 'Saving…' : 'Read the list'}
        </button>
      </div>
      {!ready && !busy && <p className="help">Add a name and a photo to continue.</p>}
    </section>
  );
}
