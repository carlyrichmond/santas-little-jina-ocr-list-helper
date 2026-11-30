import { errors } from '@elastic/elasticsearch';

/** True for a "not found" response from Elasticsearch (a 404), which is often an expected answer. */
export function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { statusCode?: number }).statusCode === 404;
}

/**
 * A readable message for an error. For an Elasticsearch error response this is the root cause, which says
 * far more than the generic top-level reason (for example the reason an inference endpoint was rejected).
 */
export function errorMessage(e: unknown): string {
  if (e instanceof errors.ResponseError) {
    const error = (e.meta?.body as { error?: { reason?: string; caused_by?: { reason?: string } } } | undefined)?.error;
    return error?.caused_by?.reason ?? error?.reason ?? e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
