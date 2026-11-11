export interface Endpoint {
  taskType: string;
  id: string;
}

/**
 * Preconfigured endpoints (IDs starting with ".") are managed by Elastic and can't be deleted,
 * so they're split out to be reported rather than deleted.
 */
export function splitEndpoints(endpoints: Endpoint[]) {
  return {
    deletable: endpoints.filter((e) => !e.id.startsWith('.')),
    skipped: endpoints.filter((e) => e.id.startsWith('.')),
  };
}
