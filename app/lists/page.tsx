import { redirect } from 'next/navigation';
import AllLists from '@/components/AllLists';
import Masthead from '@/components/Masthead';
import { parseListParams, listsHref } from '@/lib/list-params';
import { LISTS_PAGE_SIZE, searchLists, type ListsPage } from '@/lib/lists';

export const dynamic = 'force-dynamic';
export const metadata = { title: "All lists · Santa's List Helper" };

export default async function AllListsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const { q, filter, page } = parseListParams(await searchParams);

  let data: ListsPage | null = null;
  try {
    data = await searchLists({ q, filter, page });
  } catch (e) {
    console.error('Could not load the lists', e);
  }

  // A page past the end (a stale link, or lists deleted since) goes to the last page rather than showing nothing.
  if (data && data.lists.length === 0 && data.total > 0 && page > 1) {
    redirect(listsHref({ q, filter, page: Math.ceil(data.total / LISTS_PAGE_SIZE) }));
  }

  const { all, review } = data?.overall ?? { all: 0, review: 0 };
  return (
    <>
      <Masthead compact current="lists">
        <div className="lists-head">
          <h1>All lists</h1>
          {data && (
            <p>
              {all} {all === 1 ? 'list' : 'lists'}, {review} to review
            </p>
          )}
        </div>
      </Masthead>
      <div className="page">
        {data ? (
          <AllLists data={data} q={q} filter={filter} page={page} />
        ) : (
          <div className="table-panel empty" role="alert">
            <h2>Could not load the lists</h2>
            <p>Check that Elasticsearch is running and set up (npm run setup-es), then reload.</p>
          </div>
        )}
      </div>
    </>
  );
}
