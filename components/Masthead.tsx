import Link from 'next/link';

interface Props {
  /** The shorter masthead used on list pages. */
  compact?: boolean;
  children: React.ReactNode;
}

/** Brand night-sky masthead: the wordmark plus whatever hero content the page passes in. */
export default function Masthead({ compact = false, children }: Props) {
  return (
    <header className={`sky${compact ? ' compact' : ''}`}>
      <div className="topbar">
        <Link href="/" className="wordmark">
          {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
          <img className="jina-logo" src="/jina-logo.webp" alt="Jina" />
          Bells
        </Link>
        {!compact && (
          <span className="tagline">Santa&apos;s list helper, powered by jina-ocr-v1 and Elasticsearch</span>
        )}
      </div>
      <div className="hero">{children}</div>
    </header>
  );
}
