'use client';

import { useState } from 'react';

export default function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${location.origin}${path}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link', `${location.origin}${path}`);
    }
  }

  return (
    <button type="button" onClick={copy}>
      {copied ? '✓ Copied' : '🔗 Copy list URL'}
    </button>
  );
}
