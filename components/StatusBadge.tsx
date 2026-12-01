import type { ListStatus } from '@/lib/lists';

/** What a person sees: a finished list is "To review" until someone confirms its transcript. */
type DisplayStatus = Exclude<ListStatus, 'done'> | 'review' | 'confirmed';

const LABELS: Record<DisplayStatus, string> = {
  pending: 'Waiting',
  processing: 'Reading',
  review: 'To review',
  confirmed: 'Confirmed',
  failed: 'Failed',
};

const CLASSES: Record<DisplayStatus, string> = {
  pending: 'badge-pending',
  processing: 'badge-processing',
  review: 'badge-review',
  confirmed: 'badge-done',
  failed: 'badge-failed',
};

export function displayStatus(status: ListStatus, confirmed: boolean): DisplayStatus {
  if (status !== 'done') return status;
  return confirmed ? 'confirmed' : 'review';
}

/**
 * EUI-style status badge, one per list. The label always accompanies the colour, so status never relies on
 * colour alone. Only a confirmed list is green.
 */
export default function StatusBadge({ status, confirmed = false }: { status: ListStatus; confirmed?: boolean }) {
  const shown = displayStatus(status, confirmed);
  return <span className={`badge ${CLASSES[shown]}`}>{LABELS[shown]}</span>;
}
