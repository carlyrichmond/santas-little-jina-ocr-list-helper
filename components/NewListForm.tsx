"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { prepareImage, type PreparedImage } from "@/lib/image";
import CameraCapture from "./CameraCapture";

type Mode = "camera" | "upload";

export default function NewListForm() {
  const router = useRouter();
  const [childName, setChildName] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPicked(blob: Blob) {
    setError(null);
    try {
      setImage(await prepareImage(blob));
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Something went wrong reading that image",
      );
    }
  }

  function reset() {
    setImage(null);
    setMode(null);
    setError(null);
  }

  const ready = childName.trim() !== "" && image !== null;

  async function submit() {
    if (!image) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          childName,
          image: { base64: image.base64, contentType: image.contentType },
          source: mode ?? "upload",
        }),
      });
      // A proxy or crash can return a non-JSON error page.
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the list");
      router.push(body.listUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the list");
      setBusy(false);
    }
  }

  return (
    <div className="new-list-form">
      <h2>Create a new list</h2>
      <div className="card stack">
        <div>
          <label htmlFor="childName">Child&apos;s first name</label>
          <input
            id="childName"
            type="text"
            maxLength={40}
            value={childName}
            onChange={(e) => setChildName(e.target.value)}
            placeholder="Emma"
          />
        </div>

        {!image && mode === null && (
          <div className="stack">
            <button type="button" onClick={() => setMode("camera")}>
              📷 Take photo
            </button>
            <button type="button" onClick={() => setMode("upload")}>
              ⬆ Upload scan
            </button>
          </div>
        )}

        {!image && mode === "camera" && <CameraCapture onCapture={onPicked} />}

        {!image && mode === "upload" && (
          <input
            type="file"
            accept="image/*"
            onChange={(e) => e.target.files?.[0] && onPicked(e.target.files[0])}
          />
        )}

        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="preview"
            src={image.previewUrl}
            alt="Preview of the captured list"
          />
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="row">
          {mode !== null && (
            <button type="button" onClick={reset} disabled={busy}>
              {image ? "Retake" : "Back"}
            </button>
          )}
          <button
            type="button"
            className="primary"
            onClick={submit}
            disabled={!ready || busy}
            >
            {busy ? "Saving…" : "Read the list"}
          </button>
        </div>
      </div>
    </div>
  );
}
