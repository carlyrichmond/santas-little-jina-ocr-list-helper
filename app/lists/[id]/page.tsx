import Link from 'next/link';
import { notFound } from 'next/navigation';
import CopyLink from '@/components/CopyLink';
import StreamingTranscript from '@/components/StreamingTranscript';
import { getList } from '@/lib/lists';

export const dynamic = 'force-dynamic';

export default async function ListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const list = await getList(id);
  if (!list) notFound();

  return (
    <>
      <p>
        <Link href="/">← New list</Link>
      </p>
      <h1>{list.child_name}&apos;s list</h1>

      <div className="stack">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="list-image" src={`/api/lists/${id}/image`} alt={`${list.child_name}'s Christmas list`} />
        <CopyLink path={`/lists/${id}`} />
      </div>

      <StreamingTranscript id={id} initialText={list.ocr_markdown ?? ''} initialStatus={list.status} />
    </>
  );
}
