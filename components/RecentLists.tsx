import Link from 'next/link';
import { recentLists } from '@/lib/lists';
import StatusBadge from './StatusBadge';

const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default async function RecentLists() {
  let lists: Awaited<ReturnType<typeof recentLists>> = [];
  try {
    lists = await recentLists(10);
  } catch {
    return (
      <section className="panel" aria-labelledby="recent-lists">
        <h2 id="recent-lists" className="panel-title">
          Recent lists
        </h2>
        <p className="muted">Recent lists will appear here once Elasticsearch is set up.</p>
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="recent-lists">
      <h2 id="recent-lists" className="panel-title">
        Recent lists
      </h2>
      {lists.length === 0 ? (
        <p className="muted">No lists yet. Read your first letter and it will appear here.</p>
      ) : (
        <ul className="recent">
          {lists.map((l) => (
            <li key={l.id}>
              <Link href={`/lists/${l.id}`}>
                <span className="name">{l.child_name}</span>
                {l.created_at && <time dateTime={l.created_at}>{when.format(new Date(l.created_at))}</time>}
                <StatusBadge status={l.status} confirmed={Boolean(l.confirmed_at)} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href="/lists" className="view-all">
        View all lists
      </Link>
    </section>
  );
}
