export type Status = 'ok' | 'created' | 'skipped' | 'failed';
export interface SetupResult {
  name: string;
  status: Status;
  note?: string;
}

/** document_extraction needs Elasticsearch 9.6+. Serverless is always current. */
export function isOldVersion(version: string, buildFlavor?: string): boolean {
  if (buildFlavor === 'serverless') return false;
  const [major, minor] = version.split('.').map(Number);
  return major < 9 || (major === 9 && minor < 6);
}

/** Setup only fails the run (exit 1) if the connection or a required resource failed. */
export function isBlocked(results: SetupResult[], required: string[]): boolean {
  return results.some((r) => r.status === 'failed' && (required.includes(r.name) || r.name === 'connection'));
}
