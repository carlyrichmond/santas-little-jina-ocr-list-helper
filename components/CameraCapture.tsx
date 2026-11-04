'use client';

import { useEffect, useRef, useState } from 'react';

interface Props {
  onCapture: (blob: Blob) => void;
}

/** Live rear-camera preview. Falls back to the native camera/file input when getUserMedia isn't available. */
export default function CameraCapture({ onCapture }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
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
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    canvas.toBlob((blob) => blob && onCapture(blob), 'image/jpeg', 0.95);
  }

  if (fallback) {
    return (
      <div className="stack">
        <p className="muted">Live camera isn&apos;t available here, so we&apos;ll use your device camera instead.</p>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => e.target.files?.[0] && onCapture(e.target.files[0])}
        />
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="camera">
        <video ref={videoRef} autoPlay playsInline muted />
        <div className="frame" />
      </div>
      <button type="button" className="primary" onClick={capture}>
        📷 Capture
      </button>
    </div>
  );
}
