import type { ListStatus } from '@/lib/lists';

const LABELS: Record<ListStatus, string> = {
  pending: 'Waiting',
  processing: 'Reading',
  done: 'Done',
  failed: 'Failed',
};

/** EUI-style status badge. The label always accompanies the colour, so status never relies on colour alone. */
export default function StatusBadge({ status }: { status: ListStatus }) {
  return <span className={`badge badge-${status}`}>{LABELS[status]}</span>;
}
