'use client';

import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';

interface Props {
  onCapture: (blob: Blob) => void;
}

/** Live rear-camera preview. Falls back to the native camera/file input when getUserMedia isn't available. */
export default function CameraCapture({ onCapture }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // The canvas can hand back no image (low memory, a stopped stream), which would otherwise look like a dead button.
  const [captureFailed, setCaptureFailed] = useState(false);
  // Only mounted after the user picks "Take photo", so reading `navigator` during init is safe (no SSR mismatch).
  const [fallback, setFallback] = useState<boolean>(
    () => typeof navigator !== 'undefined' && !navigator.mediaDevices?.getUserMedia,
  );

  useEffect(() => {
    if (fallback) return;

    let stream: MediaStream | undefined;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (videoRef.current) videoRef.current.srcObject = s;
      })
      .catch(() => setFallback(true));

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [fallback]);

  function capture() {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    setCaptureFailed(false);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onCapture(blob);
        else setCaptureFailed(true);
      },
      'image/jpeg',
      0.95,
    );
  }

  if (fallback) {
    return (
      <div className="stack">
        <label htmlFor="camera-fallback">Photo of the letter</label>
        <input
          id="camera-fallback"
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => e.target.files?.[0] && onCapture(e.target.files[0])}
        />
        <p className="help">Live camera isn&apos;t available here, so we&apos;ll use your device camera instead.</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="camera">
        <video ref={videoRef} autoPlay playsInline muted />
        <div className="frame-guide">
          <span>Fit the whole letter inside the frame</span>
        </div>
      </div>
      {captureFailed && (
        <div className="callout" role="alert">
          <strong>Couldn&apos;t capture that photo. Please try again.</strong>
        </div>
      )}
      <button type="button" className="btn btn-fill btn-block" onClick={capture}>
        <Icon name="camera" />
        Capture photo
      </button>
    </div>
  );
}
