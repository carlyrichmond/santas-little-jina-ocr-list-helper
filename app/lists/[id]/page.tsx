import Link from 'next/link';
import { notFound } from 'next/navigation';
import CopyLink from '@/components/CopyLink';
import Icon from '@/components/Icon';
import Masthead from '@/components/Masthead';
import StreamingTranscript from '@/components/StreamingTranscript';
import { getList } from '@/lib/lists';

export const dynamic = 'force-dynamic';

export default async function ListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const list = await getList(id);
  if (!list) notFound();

  return (
    <>
      <Masthead compact>
        <Link href="/" className="back">
          <Icon name="back" />
          New list
        </Link>
        <div className="list-head">
          <h1>{list.child_name}&apos;s list</h1>
          <CopyLink path={`/lists/${id}`} />
        </div>
      </Masthead>

      <div className="page">
        <div className="reading">
          <figure className="letter">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/lists/${id}/image`} alt={`${list.child_name}'s Christmas list`} />
          </figure>
          <StreamingTranscript
            id={id}
            initialText={list.ocr_markdown ?? ''}
            initialStatus={list.status}
            initialConfirmedAt={list.confirmed_at}
          />
        </div>
      </div>
    </>
  );
}
