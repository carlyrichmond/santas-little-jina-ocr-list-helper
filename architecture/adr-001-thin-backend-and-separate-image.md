# ADR-001: Keep Next.js as a thin backend over Elasticsearch, and split the image out of the list document

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Proposed
**Date:** 2026-11-10
**Deciders:** Carly Richmond

## Context

JinaBells is a demo app for talks and articles. It shows `document_extraction` with jina-ocr-v1 on EIS. It is run locally, handles a handful of lists, and is meant to be easy for readers to reproduce. The goal is to show that Elasticsearch can be the store and the inference gateway, not to build a scalable product. The OCR request and stream shapes are confirmed against a live `.jina-reader` endpoint. Other claims below about live behaviour, such as concurrency and timeouts, are not verified.

## Decision

Keep the overall architecture: browser, Next.js route handlers, Elasticsearch with EIS endpoints. Make one structural change: store the image in its own index (or document) instead of inside `christmas-lists`. Treat the remaining findings as optional.

## Options considered

### Option A: Current design (Next.js BFF, Elasticsearch as sole backend, image inside the list doc)
| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one app, one external dependency |
| Cost | Lowest: no extra services |
| Scalability | Fine for a demo, weak for images (see consequences) |
| Team familiarity | High: TypeScript and Next.js |

**Pros:** Single dependency, so setup is `npm run setup-es`. The Elastic story stays clear. The API key never reaches the browser. Optimistic concurrency stops duplicate paid OCR runs. The route relays the endpoint's stream as SSE (today a single event, see the [OCR request flow](ARCHITECTURE.md#ocr-request-flow)).
**Cons:** Every status change rewrites the whole document including the base64 image.

### Option B: Option A plus a separate `christmas-list-images` index (recommended)
| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one more index, one more `get` |
| Cost | Same |
| Scalability | Better: list updates stay small, searches never touch image bytes |
| Team familiarity | High |

**Pros:** `update` in Elasticsearch reindexes the full document, so claim, done and release currently each rewrite the image (2 to 3 times per list). Splitting removes that. The `strict` lists mapping and `recentLists` no longer need `_source_excludes` workarounds. Deleting an image becomes independent of deleting the transcript.
**Cons:** Two writes on create. Cleanup and setup scripts need updating.

### Option C: Object storage (S3 or GCS) for images, URL in the document
**Pros:** Right answer for production. **Cons:** Adds a second service, credentials and a setup step, and breaks the "images stay in Elasticsearch" privacy statement in the README. Not worth it for a demo.

### Option D: Browser calls Elasticsearch directly
Rejected: it would expose the API key and remove the server-side concurrency control.

### Option E: Ingest pipeline runs OCR on index
Worth a quick check, not a recommendation. If an inference processor supports `document_extraction`, indexing the image would trigger OCR with no custom claim logic. It would lose the streamed relay to the browser. The endpoint currently sends the transcript as a single event, so the visible loss is small, but I haven't confirmed processor support.

## Trade-off analysis

For a demo, simplicity and clarity outweigh scale, so A or B beats C to E. B costs little and fixes the only issue that grows with usage. The claim/poll logic in the OCR route is more machinery than a single-user demo needs, but it is already written, tested, and prevents paying for duplicate OCR from React StrictMode or a double tab, so I would keep it.

## Other findings (not part of the decision)

1. **Enumerable private data.** `GET /api/lists` returns every list ID and child name, and `/api/lists/{id}/image` serves the photo to anyone who has the ID. There is no auth. README already says local-only, which is the right mitigation. If it is ever hosted, add auth or at least remove the public list.
2. **Setup/extract mismatch.** `ES_EXTRACT_INFERENCE_ID` is defined in `lib/es.ts` but nothing reads it, and `setup-es.ts` never creates a `chat_completion` endpoint. Either build the item extraction and add the endpoint, or remove the variable.
3. **One API key for runtime and setup.** README lists runtime privileges only. Setup needs `manage_inference` and index creation. Suggest two keys or say so explicitly.
4. **Image round trip.** Elasticsearch to Next.js to Elasticsearch to EIS moves the base64 image over the network twice per OCR run. The API reference says `format` can also be `url`, though not every model supports every format, and I haven't tried a URL for images. If it works, a signed or public image URL could remove the round trip.
5. **Planned toy flow.** `semantic_text` with `copy_to` is a good fit. When built, consider hybrid retrieval (semantic plus age and price filters) rather than semantic alone, since `age_min`, `age_max` and `price` are already mapped.

## Consequences

- **Easier:** list status updates and recent-list queries stay cheap and small; image lifecycle is independent.
- **Harder:** create is two writes and cleanup must handle both indices.
- **Revisit:** the OCR body and stream shapes if the endpoint changes (it is a technical preview), how longer lists stream, and auth if the app is ever deployed beyond localhost.

## Action items

1. [ ] Add `christmas-list-images` (`image_data`, `image_content_type`) to `setup-es.ts` and `cleanup-es.ts`.
2. [ ] Update `createList`, `getListWithImage`, `claimList` and the image route in `lib/lists.ts` and `app/api/lists/**`.
3. [ ] Resolve the `ES_EXTRACT_INFERENCE_ID` setup mismatch.
4. [x] Document setup privileges separately from runtime privileges in the README.
5. [x] Replace the README "Architecture TODO" with the diagrams in [ARCHITECTURE.md](ARCHITECTURE.md) (the README now links there).
