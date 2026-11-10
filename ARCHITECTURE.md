# JinaBells architecture

Contains the C4 diagrams (rendered by GitHub via Mermaid) and ADR-001, which evaluates the current design.

## Overview

Architecturally, it comprises of the following components:

1. A simple Next.js PWA
2. A set of scripts to setup and clean up the Elasticsearch inference endpoints and indices

## C4 level 1: System context

```mermaid
C4Context
  title JinaBells - System context

  Person(santa, "Santa / elf", "Photographs or uploads a child's handwritten Christmas list")
  System(app, "JinaBells", "Next.js PWA that transcribes handwritten lists and stores them")
  System_Ext(elastic, "Elastic (Cloud Hosted 9.6+ or Serverless)", "Stores lists and runs OCR and embeddings through the Elastic Inference Service (EIS)")

  Rel(santa, app, "Uses", "HTTPS, camera access")
  Rel(app, elastic, "Indexes lists, streams OCR, (planned) searches toys", "HTTPS, API key")
```

## C4 level 2: Containers

```mermaid
C4Container
  title JinaBells - Containers and connectivity to Elastic

  Person(santa, "Santa / elf", "Uses the app on a phone or laptop")

  System_Boundary(app, "JinaBells (Next.js 16, Node runtime)") {
    Container(ui, "PWA UI", "React 19, App Router", "Camera capture, upload, client-side resize to 2048px JPEG, streaming transcript with edit and retry")
    Container(api, "API route handlers", "Next.js /app/api/lists/**", "Create list, serve image, claim and run OCR, relay the stream as SSE, patch transcript")
  }

  System_Boundary(elastic, "Elastic deployment (9.6+ or Serverless)") {
    ContainerDb(lists, "christmas-lists", "Elasticsearch index", "child_name, status, ocr_markdown, image_data (base64), items (planned)")
    ContainerDb(toys, "toys (planned)", "Elasticsearch index", "Toy catalog with semantic_text field")
    Container(ocr, "document_extraction endpoint", "EIS: .jina-reader (jina-ocr-v1)", "Image to Markdown transcript, streamed")
    Container(embed, "text_embedding endpoint", "EIS: jina-embeddings-v5-text-small", "Embeddings for toy matching (planned flow)")
  }

  System_Boundary(tooling, "Setup tooling (run by the developer, not part of the app flow)") {
    Container(setup, "Setup and cleanup scripts", "tsx", "setup-es and cleanup-es create or delete endpoints and indices")
  }

  Rel(santa, ui, "Uses", "HTTPS")
  Rel(ui, api, "POST /api/lists, GET image, PATCH transcript", "JSON")
  Rel(ui, api, "GET /api/lists/{id}/ocr", "SSE (EventSource)")
  Rel(api, lists, "index, get, update (optimistic concurrency), search", "@elastic/elasticsearch, API key")
  Rel(api, ocr, "POST /_inference/document_extraction/{id}/_stream", "Base64 image in, SSE out")
  Rel(setup, ocr, "Check or create endpoint", "REST")
  Rel(setup, embed, "Create endpoint", "REST")
  Rel(setup, lists, "Create mappings, delete on cleanup", "REST")
  Rel(setup, toys, "Create mappings", "REST")
  Rel(toys, embed, "semantic_text inference at index and query time", "internal")

  UpdateLayoutConfig($c4ShapeInRow="2", $c4BoundaryInRow="3")
```

### OCR request flow

1. The browser resizes the photo and `POST`s it with the child's first name. The server writes one document to `christmas-lists` with status `pending`.
2. The list page opens an `EventSource` on `/api/lists/{id}/ocr`.
3. The handler claims the list (`pending` to `processing`) using `if_seq_no` and `if_primary_term`, so only one request runs OCR.
4. It reads the image from Elasticsearch and sends it to the `document_extraction` endpoint as base64.
5. It relays the stream to the browser as `delta` events, then stores the transcript and sets status `done`.

---

# ADR-001: Keep Next.js as a thin backend over Elasticsearch, and split the image out of the list document

**Status:** Proposed
**Date:** 2026-11-10
**Deciders:** Carly Richmond

## Context

JinaBells is a demo app for talks and articles. It shows `document_extraction` with jina-ocr-v1 on EIS. It is run locally, handles a handful of lists, and is meant to be easy for readers to reproduce. The goal is to show that Elasticsearch can be the store and the inference gateway, not to build a scalable product. The OCR request and stream shapes are still unconfirmed against a live cluster (README status note), so no claims below about live behaviour are verified.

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

**Pros:** Single dependency, so setup is `npm run setup-es`. The Elastic story stays clear. The API key never reaches the browser. Optimistic concurrency stops duplicate paid OCR runs. Streaming gives good demo UX.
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
Worth a quick check, not a recommendation. If an inference processor supports `document_extraction`, indexing the image would trigger OCR with no custom claim logic. It would lose token streaming, which is the best part of the demo, and I haven't confirmed processor support.

## Trade-off analysis

For a demo, simplicity and clarity outweigh scale, so A or B beats C to E. B costs little and fixes the only issue that grows with usage. The claim/poll logic in the OCR route is more machinery than a single-user demo needs, but it is already written, tested, and prevents paying for duplicate OCR from React StrictMode or a double tab, so I would keep it.

## Other findings (not part of the decision)

1. **Enumerable private data.** `GET /api/lists` returns every list ID and child name, and `/api/lists/{id}/image` serves the photo to anyone who has the ID. There is no auth. README already says local-only, which is the right mitigation. If it is ever hosted, add auth or at least remove the public list.
2. **Setup/extract mismatch.** `ES_EXTRACT_INFERENCE_ID` is read in `lib/es.ts` but `setup-es.ts` never creates a `chat_completion` endpoint. Either add one or document that you must create it yourself.
3. **One API key for runtime and setup.** README lists runtime privileges only. Setup needs `manage_inference` and index creation. Suggest two keys or say so explicitly.
4. **Image round trip.** Elasticsearch to Next.js to Elasticsearch to EIS moves the base64 image over the network twice per OCR run. This is unavoidable if the endpoint only accepts base64. If it accepts a URL, that could be revisited.
5. **Planned toy flow.** `semantic_text` with `copy_to` is a good fit. When built, consider hybrid retrieval (semantic plus age and price filters) rather than semantic alone, since `age_min`, `age_max` and `price` are already mapped.

## Consequences

- **Easier:** list status updates and recent-list queries stay cheap and small; image lifecycle is independent.
- **Harder:** create is two writes and cleanup must handle both indices.
- **Revisit:** the OCR body and stream shapes once tested against a live cluster; auth if the app is ever deployed beyond localhost.

## Action items

1. [ ] Add `christmas-list-images` (`image_data`, `image_content_type`) to `setup-es.ts` and `cleanup-es.ts`.
2. [ ] Update `createList`, `getListWithImage`, `claimList` and the image route in `lib/lists.ts` and `app/api/lists/**`.
3. [ ] Resolve the `ES_EXTRACT_INFERENCE_ID` setup mismatch.
4. [ ] Document setup privileges separately from runtime privileges in the README.
5. [ ] Replace the README "Architecture TODO" with the diagrams above.
