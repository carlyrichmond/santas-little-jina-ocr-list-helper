import { Client } from '@elastic/elasticsearch';

let client: Client | undefined;

// EIS inference endpoint IDs
export const OCR_INFERENCE_ID = process.env.ES_OCR_INFERENCE_ID ?? '.jina-reader';
export const EMBED_INFERENCE_ID = process.env.ES_EMBED_INFERENCE_ID ?? 'santa-embed';
export const EXTRACT_INFERENCE_ID = process.env.ES_EXTRACT_INFERENCE_ID ?? '';

// Elasticsearch indices
export const LISTS_INDEX = 'christmas-lists';
export const TOYS_INDEX = 'toys';

/**
 * Create Elasticsearch client instance
 * @returns Elasticsearch client
 */
export function getClient(): Client {
  if (!client) {
    const node = process.env.ES_URL;
    const apiKey = process.env.ES_API_KEY;
    if (!node || !apiKey) {
      throw new Error('ES_URL and ES_API_KEY must be set');
    }
    client = new Client({ node, auth: { apiKey } });
  }
  return client;
}