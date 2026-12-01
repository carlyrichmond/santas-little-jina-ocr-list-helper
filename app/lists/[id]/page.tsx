import Link from 'next/link';
import { notFound } from 'next/navigation';
import CopyLink from '@/components/CopyLink';
import Icon from '@/components/Icon';
import Masthead from '@/components/Masthead';
import StreamingTranscript from '@/components/StreamingTranscript';
import { getList } from '@/lib/lists';

export const dynamic = 'force-dynamic';

// UTC, so the server and the browser print the same text (as the confirmed date does).
const uploaded = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

export default async function ListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const list = await getList(id);
  if (!list) notFound();

  return (
    <>
      <Masthead compact current="lists">
        <Link href="/lists" className="back">
          <Icon name="back" />
          All lists
        </Link>
        <div className="list-head">
          <h1>{list.child_name}&apos;s list</h1>
          <CopyLink path={`/lists/${id}`} />
        </div>
      </Masthead>

      <div className="page">
        <div className="reading">
          <div>
            <figure className="letter">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/lists/${id}/image`} alt={`${list.child_name}'s Christmas list`} />
            </figure>
            <dl className="upload-details">
              <div>
                <dt>Uploaded</dt>
                <dd>
                  {list.created_at ? (
                    <time dateTime={list.created_at}>{uploaded.format(new Date(list.created_at))}</time>
                  ) : (
                    'Unknown'
                  )}
                </dd>
              </div>
              <div>
                <dt>From</dt>
                <dd>{list.source === 'camera' ? 'Camera' : 'Upload'}</dd>
              </div>
            </dl>
          </div>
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
