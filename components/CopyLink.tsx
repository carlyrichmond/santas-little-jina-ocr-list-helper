'use client';

import { useState } from 'react';
import Icon from './Icon';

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
    <button type="button" className="btn btn-ghost" onClick={copy} aria-live="polite">
      <Icon name={copied ? 'check' : 'link'} />
      {copied ? 'List link copied' : 'Copy list link'}
    </button>
  );
}
