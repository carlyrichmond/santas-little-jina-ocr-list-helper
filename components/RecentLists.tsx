import Link from 'next/link';
import { recentLists } from '@/lib/lists';

export default async function RecentLists() {
  let lists: Awaited<ReturnType<typeof recentLists>> = [];
  try {
    lists = await recentLists(10);
  } catch {
    return <p className="muted">Recent lists will appear here once Elasticsearch is set up.</p>;
  }
  if (lists.length === 0) return null;

  return (
    <section>
      <h2>Recent lists</h2>
      <ul className="recent">
        {lists.map((l) => (
          <li key={l.id}>
            <Link href={`/lists/${l.id}`}>
              <span>{l.child_name}</span>
              <span className={`muted status status-${l.status}`}>{l.status}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
