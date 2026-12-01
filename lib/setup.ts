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

/** Preconfigured endpoints (IDs starting with ".") are managed by Elastic: they can be used but not created. */
export type EndpointAction = 'use' | 'create' | 'missing_preconfigured';

/** What to do about an inference endpoint, given whether a lookup by ID found it. */
export function endpointAction(id: string, exists: boolean): EndpointAction {
  if (exists) return 'use';
  return id.startsWith('.') ? 'missing_preconfigured' : 'create';
}

/** The `record` name of an endpoint check. The task type is only known (and shown) when the endpoint is created. */
export function endpointResultName(kind: 'document_extraction' | 'embedding', id: string): string {
  return `inference ${kind}/${id}`;
}

/**
 * Resources whose failure fails the run. The lists index now needs the embedding endpoint too: index creation
 * does not check that a `semantic_text` field's endpoint exists, so setup refuses to create the index without it.
 */
export function requiredResults(ocrId: string, embedId: string, listsIndex: string): string[] {
  return [
    endpointResultName('document_extraction', ocrId),
    endpointResultName('embedding', embedId),
    `index ${listsIndex}`,
  ];
}

/** Fields the lists index needs for confirming a transcript. Older indices were created without them. */
export const CONFIRM_FIELDS = ['confirmed_at', 'ocr_semantic'] as const;

/**
 * Which of the confirm fields an existing index's mapping lacks. Takes the response of `indices.getMapping`
 * (`{ <index>: { mappings: { properties } } }`). The index mapping is strict, so a missing field means editing
 * and confirming fail. Used only to warn: setup never fails or blocks on it.
 */
export function missingListFields(mappingResponse: unknown): string[] {
  const missing = new Set<string>();
  const entries = Object.values((mappingResponse ?? {}) as Record<string, { mappings?: { properties?: object } }>);
  for (const entry of entries) {
    const props = entry?.mappings?.properties ?? {};
    for (const field of CONFIRM_FIELDS) if (!(field in props)) missing.add(field);
  }
  return CONFIRM_FIELDS.filter((f) => missing.has(f));
}
