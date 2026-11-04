import NewListForm from '@/components/NewListForm';
import RecentLists from '@/components/RecentLists';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <>
      <NewListForm />
      <RecentLists />
    </>
  );
}
