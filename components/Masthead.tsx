import Link from 'next/link';

interface Props {
  /** The shorter masthead used on list pages. */
  compact?: boolean;
  /** Which main-navigation link is the current page. */
  current?: 'new' | 'lists';
  children: React.ReactNode;
}

/** Brand night-sky masthead: the wordmark plus whatever hero content the page passes in. */
export default function Masthead({ compact = false, current, children }: Props) {
  return (
    <header className={`sky${compact ? ' compact' : ''}`}>
      <div className="topbar">
        <Link href="/" className="wordmark">
          {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
          <img className="jina-logo" src="/jina-logo.webp" alt="Jina" />
          Bells
        </Link>
        <nav className="topnav" aria-label="Main">
          <Link href="/" aria-current={current === 'new' ? 'page' : undefined}>
            New list
          </Link>
          <Link href="/lists" aria-current={current === 'lists' ? 'page' : undefined}>
            All lists
          </Link>
        </nav>
      </div>
      <div className="hero">{children}</div>
    </header>
  );
}
