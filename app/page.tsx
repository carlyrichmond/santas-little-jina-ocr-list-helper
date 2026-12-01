import Masthead from '@/components/Masthead';
import NewListForm from '@/components/NewListForm';
import RecentLists from '@/components/RecentLists';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <>
      <Masthead current="new">
        <h1>Read every letter to Santa</h1>
        <p>
          Photograph a child&apos;s handwritten list. Jina turns it into text you can check, fix and share with the
          workshop.
        </p>
      </Masthead>
      <div className="page">
        <div className="home-grid">
          <NewListForm />
          <RecentLists />
        </div>
      </div>
    </>
  );
}
